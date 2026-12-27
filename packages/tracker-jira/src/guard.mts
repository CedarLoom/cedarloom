// The guard's judge of Jira (guard.mts): of Atlassian's acli and of requests to Jira's REST API (http.mts), Cloud's /rest/api/3 and
// Data Center's /rest/api/2. Jira has no consent label, so a removal or description edit needs autonomy.actions.removals to pass it; a transition's target the
// guard cannot read (a REST transition id) counts as one that may close the work item as Won't Do.
import { type ApiRequest, decode, holdsOwnerLabel, optionValues, ownerLabel, positionals, riskLabelIn } from '@cedarloom/config/guard-calls';
import { FILLED, held } from '@cedarloom/config/guard-names';
import { commandIn, commands, pathOf, type Patterns, routeIn, routes } from '@cedarloom/config/guard-patterns';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'jira'> = {
  'jira-admin': { description: 'a Jira admin operation', reason: SHARED.ownerDoes, match: 'Changes of projects, fields, filters, users and other settings', examples: { refused: ['acli jira project delete --key P'], passes: ['acli jira project list'] } },
  'jira-token': { description: 'a command that changes an Atlassian sign-in', reason: SHARED.ownerDoes, match: 'acli auth, but its status', examples: { refused: ['acli jira auth login'], passes: ['acli jira auth status'] } },
  'jira-removal': { description: "a removal of a Jira work item without the owner's consent (a delete, an archive, a transition that may close it as Won't Do, or a Duplicate link)", reason: 'Ask the owner: they do it on Jira, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: "A delete, an archive, a transition that may close the item as Won't Do, and a Duplicate link", examples: { refused: ['acli jira workitem delete --key KEY-1'], passes: ['acli jira workitem transition --key KEY-1 --status Done'] } },
  'jira-body': { description: 'a Jira work item description edit that may drop Done when items', reason: 'Ask the owner: they edit it on Jira, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: "A write of a work item's description", examples: { refused: ['acli jira workitem edit --key KEY-1 --description "New text"'], passes: ['acli jira workitem edit --key KEY-1 --summary "New title"'] } },
  'jira-owner-label': { ...SHARED.ownerLabel, reason: `${SHARED.ownerLabel.reason} \`cedarloom issue edit <KEY-n> --add-label <name>\` adds a label and keeps the others.`, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ['acli jira workitem edit --key KEY-1 --labels bug'], passes: ['acli jira workitem create --project P --type Bug --summary x --label bug'] } },
};

// The patterns of each rule. Every call one matches is refused; what else a rule refuses is read by the code of its judge below.
export const PATTERNS = {
  'jira-admin': [
    ...commands(
      'acli admin user', 'acli jira project create', 'acli jira project update', 'acli jira project delete', 'acli jira project archive', 'acli jira project restore',
      'acli jira field create', 'acli jira field delete', 'acli jira field cancel-delete', 'acli jira filter change-owner',
    ),
    // Projects, schemes, workflows, roles, groups, users, fields, webhooks and the site's settings.
    ...routes(
      'rest/api/*/project/**', 'rest/api/*/projectcategory/**', 'rest/api/*/permissionscheme/**', 'rest/api/*/notificationscheme/**', 'rest/api/*/issuesecurityschemes/**',
      'rest/api/*/workflow/**', 'rest/api/*/workflows/**', 'rest/api/*/workflowscheme/**', 'rest/api/*/role/**', 'rest/api/*/group/**', 'rest/api/*/user/**', 'rest/api/*/webhook/**',
      'rest/api/*/field/**', 'rest/api/*/fieldconfiguration/**', 'rest/api/*/screens/**', 'rest/api/*/issuetype/**', 'rest/api/*/issuetypescheme/**',
      'rest/api/*/status/**', 'rest/api/*/statuses/**', 'rest/api/*/resolution/**', 'rest/api/*/priority/**', 'rest/api/*/application-properties/**', 'rest/api/*/settings/**',
    ),
  ],
} satisfies Patterns<'jira'>;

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

// The rule of a request to Jira's REST API, or null. endpoint: the path from rest/api/<version> on; own: the body's raw text,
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
    if ((existing || key === '' || key === 'bulk') && method !== 'DELETE' && (input || (setsLabels(text, body !== undefined) && holdsOwnerLabel(decoded))) && held('jira-owner-label')) return 'jira-owner-label';
    if (existing && setsLabels(text, body !== undefined) && !keepsRisk(body) && held('jira-owner-label')) return 'jira-owner-label';
    if (allow) return null;
    if (((itself && method === 'DELETE') || key === 'archive' || sub === 'transitions') && held('jira-removal')) return 'jira-removal';
    if (existing && (input || /"description"\s*:/.test(text)) && held('jira-body')) return 'jira-body';
    return null;
  }
  // Cloud's bulk operations: an edit or move sets labels and descriptions, a delete or transition removes; any other but a watch counts
  // as a removal.
  if (resource === 'bulk' && key === 'issues') {
    if (['fields', 'move'].includes(sub) && (input || (setsLabels(text, body !== undefined) && (holdsOwnerLabel(decoded) || !bulkAdds(text)))) && held('jira-owner-label')) return 'jira-owner-label';
    if (allow || ['watch', 'unwatch'].includes(sub)) return null;
    // A bulk edit names the description as a field id.
    if (['fields', 'move'].includes(sub)) return (input || /"description"\s*:|"fieldid"\s*:\s*"description"/.test(text)) && held('jira-body') ? 'jira-body' : null;
    return held('jira-removal') ? 'jira-removal' : null;
  }
  // A link type by its name; one by id, from input or in a body that is no JSON may be Duplicate.
  if (resource === 'issuelink' && !allow) {
    // One type member alone: HTTPie sends the last of repeated items.
    const types = fields.filter((f) => f.startsWith('type='));
    const typed = types.length === 1 ? types[0]!.slice('type='.length) : undefined;
    let type: unknown;
    try { type = typed === undefined ? undefined : (JSON.parse(typed) as { name?: unknown } | null)?.name; } catch { type = undefined; }
    if ((input || typeof type !== 'string' || closing([type])) && held('jira-removal')) return 'jira-removal';
  }
  return routeIn(PATTERNS['jira-admin'], method, pathOf(['rest', 'api', 'latest', ...parts])) && held('jira-admin') ? 'jira-admin' : null;
}

// The endpoint of a request to a path as written and its query string where it is Jira's REST API, else null: from rest/api/2, 3 or
// latest on, on any host and under any context path, as Cloud (*.atlassian.net, or the gateway's
// api.atlassian.com/ex/jira/<cloud id>) and Data Center name theirs.
export function jiraEndpoint(_host: string, path: string, query = ''): string | null {
  const written = path.split('/').filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === 'rest' && parts[k + 1] === 'api' && ['2', '3', 'latest'].includes(parts[k + 2] ?? ''));
  return at < 0 ? null : `/${written.slice(at).join('/')}${query}`;
}

// acli's one-letter switches (editor, yes), which may stand bundled before an option with a value.
const BOOLS = 'ey';

// The rule of one reading of an acli call, or null. -h and --help print help in every acli command.
function acliJudge({ words, help, rest }: ReturnType<typeof positionals>, _command: string, allow: boolean) {
  const [product = '', group = '', sub = '', fourth = ''] = words;
  const values = (short: string, long: string) => optionValues(rest, short, long, BOOLS);
  if (help.size) return null;
  if (group === 'auth' && sub !== 'status' && held('jira-token')) return 'jira-token';
  if (commandIn(PATTERNS['jira-admin'], ['acli', ...words]) && held('jira-admin')) return 'jira-admin';
  if (product !== 'jira') return null;
  if (group === 'workitem') {
    // A work item definition from a file may carry labels; --generate-json only writes a template.
    if (sub === 'create' && (labelsRefused(values('l', 'label')) || values('', 'from-json').length) && held('jira-owner-label')) return 'jira-owner-label';
    if (sub === 'create-bulk' && (values('', 'from-json').length || values('', 'from-csv').length) && held('jira-owner-label')) return 'jira-owner-label';
    // acli does not say whether --labels keeps the labels it does not name, so an edit that sets them may drop a risk label: it names the
    // critical one, and no other class.
    const set = values('l', 'labels').flatMap((v) => v.split(','));
    const critical = (v: string) => v.trim().toLowerCase().endsWith(':critical') && riskLabelIn([v]);
    if (sub === 'edit' && set.length && (!set.some(critical) || riskLabelIn(set.filter((v) => !critical(v)))) && held('jira-owner-label')) return 'jira-owner-label';
    if (sub === 'edit' && (labelsRefused(values('l', 'labels')) || riskLabelIn(values('', 'remove-labels')) || values('', 'from-json').length) && held('jira-owner-label')) return 'jira-owner-label';
    if (allow) return null;
    if ((['delete', 'archive'].includes(sub) || (sub === 'transition' && closing(values('s', 'status')))) && held('jira-removal')) return 'jira-removal';
    if (sub === 'link' && fourth === 'create' && (closing(values('', 'type')) || values('', 'from-json').length || values('', 'from-csv').length) && held('jira-removal')) return 'jira-removal';
    if (sub === 'edit' && (values('d', 'description').length || values('', 'description-file').length || values('', 'from-json').length) && held('jira-body')) return 'jira-body';
  }
  return null;
}

// The rule of one acli call (its words after acli), or null. It refuses what either reading refuses, as gh's judge does.
export function acliCategory(args: string[], command: string, allow: boolean) {
  return acliJudge(positionals(args, false), command, allow) ?? acliJudge(positionals(args, true), command, allow);
}
