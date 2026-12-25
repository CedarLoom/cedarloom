// The guard's judge of Azure DevOps (guard.mts): of az with its azure-devops extension (az repos, pipelines, boards, artifacts and
// devops) and the Azure login commands, and of requests to the REST API below _apis from az devops invoke or an HTTP client (http.mts,
// which reads az rest too). Azure DevOps has no consent label, so a work item removal or description edit needs autonomy.actions.removals to pass it.
import { type ApiRequest, decode, ownerLabel, positionals, riskLabelIn } from '@cedarloom/config/guard-calls';
import { FILLED, held } from '@cedarloom/config/guard-names';
import { commandIn, commands, pathOf, type Patterns, routeIn, routes } from '@cedarloom/config/guard-patterns';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'azure'> = {
  'azure-merge': { ...SHARED.merge, match: 'A pull request completed or set to complete by itself', examples: { refused: ['az repos pr update --id 5 --status completed'], passes: ['az repos pr update --id 5 --status abandoned'] } },
  'azure-release': { ...SHARED.release, match: 'az pipelines release create, artifacts universal publish, and the release, packaging and approval routes', examples: { refused: ['az pipelines release create --definition-name r'], passes: ['az pipelines release list'] } },
  'azure-dispatch': { ...SHARED.dispatch, match: 'az pipelines run and build queue, and the routes that start a run', examples: { refused: ['az pipelines run --name ci'], passes: ['az pipelines runs list'] } },
  'azure-admin': { description: 'an Azure DevOps admin operation', reason: SHARED.ownerDoes, match: 'Changes of projects, repositories, policies, permissions, service connections, variables and other settings', examples: { refused: ['az repos delete --id r'], passes: ['az repos list'] } },
  'azure-token': { description: 'a command that prints or changes an Azure or Azure DevOps token or sign-in', reason: SHARED.ownerDoes, match: 'az login, logout, account get-access-token, set and clear, devops login and logout, and the token routes', examples: { refused: ['az account get-access-token'], passes: ['az account show'] } },
  'azure-removal': { description: "a removal of an Azure DevOps work item without the owner's consent (a delete or the state Removed)", reason: 'Ask the owner: they do it on Azure DevOps, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: 'A delete of a work item, and the state Removed', examples: { refused: ['az boards work-item delete --id 3'], passes: ['az boards work-item update --id 3 --state Closed'] } },
  'azure-body': { description: 'an Azure DevOps work item description edit that may drop Done when items', reason: 'Ask the owner: they edit it on Azure DevOps, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: "A write of a work item's description", examples: { refused: ['az boards work-item update --id 3 --description "New text"'], passes: ['az boards work-item update --id 3 --title "New title"'] } },
  'azure-owner-label': { ...SHARED.ownerLabel, match: "A tag or label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ['az boards work-item create --type Bug --title x --fields "System.Tags=cl:uncapped"'], passes: ['az boards work-item create --type Bug --title x --fields "System.Tags=bug"'] } },
  'azure-unread': { description: 'an Azure DevOps value or request body the guard cannot read (a file, stdin or a word the shell fills in)', reason: 'Give the values literally, without @file, $ or a backtick.', match: 'A value or a request body of a work item the guard cannot read', examples: { refused: ['az boards work-item update --id 3 --state "$STATE"'], passes: ['az boards work-item update --id 3 --state Active'] } },
};

// The patterns of each rule: az commands as the azure-devops extension's commands.py and az core name them, and routes from _apis on. Every
// call one matches is refused; what else a rule refuses is read by the code of its judge below.
export const PATTERNS = {
  'azure-token': [
    ...commands('az login', 'az logout', 'az account get-access-token', 'az account set', 'az account clear', 'az devops login', 'az devops logout'),
    { route: '_apis/tokens/**', method: '**' }, { route: '_apis/tokenadmin/**', method: '**' }, { route: '_apis/token/**', method: '**' },
  ],
  'azure-release': [
    ...commands('az pipelines release create', 'az artifacts universal publish'),
    ...routes('_apis/release/**', '_apis/packaging/**', '_apis/pipelines/approvals/**'),
  ],
  'azure-dispatch': [
    ...commands('az pipelines run', 'az pipelines build queue'),
    ...routes('_apis/pipelines/*/runs/**'), { route: '_apis/build/builds/**', method: 'POST' },
  ],
  'azure-admin': [
    ...commands(
      'az repos create', 'az repos delete', 'az repos update', 'az repos import create', 'az repos ref lock', 'az repos ref unlock',
      // Of a policy, and of a policy of one type.
      'az repos policy create', 'az repos policy update', 'az repos policy delete', 'az repos policy ** create', 'az repos policy ** update', 'az repos policy ** delete',
      'az devops security group create', 'az devops security group update', 'az devops security group delete', 'az devops security group membership add', 'az devops security group membership remove',
      'az devops security permission update', 'az devops security permission reset', 'az devops security permission reset-all',
      'az devops project create', 'az devops project delete', 'az devops project update', 'az devops team create', 'az devops team delete', 'az devops team update',
      'az devops user add', 'az devops user remove', 'az devops user update',
      'az devops extension install', 'az devops extension uninstall', 'az devops extension enable', 'az devops extension disable',
      'az devops service-endpoint create', 'az devops service-endpoint azurerm create', 'az devops service-endpoint github create', 'az devops service-endpoint update', 'az devops service-endpoint delete', 'az devops service-endpoint convert',
      'az devops admin banner add', 'az devops admin banner update', 'az devops admin banner remove',
      'az devops migrations create', 'az devops migrations pause', 'az devops migrations resume', 'az devops migrations abandon',
      'az devops migrations cutover now', 'az devops migrations cutover approve', 'az devops migrations cutover set', 'az devops migrations cutover cancel',
      'az devops migrations pipelines submit', 'az devops migrations pipelines update', 'az devops migrations pipelines retry', 'az devops migrations pipelines delete',
      'az pipelines variable create', 'az pipelines variable update', 'az pipelines variable delete',
      'az pipelines variable-group create', 'az pipelines variable-group update', 'az pipelines variable-group delete',
      'az pipelines variable-group variable create', 'az pipelines variable-group variable update', 'az pipelines variable-group variable delete',
    ),
    ...routes(
      '_apis/git/repositories', '_apis/git/repositories/*', '_apis/git/recyclebin/**', '_apis/pipelines/pipelinepermissions/**', '_apis/pipelines/checks/**',
      // Settings, permissions, members, service connections, agents and secrets.
      '_apis/policy/**', '_apis/securitynamespaces/**', '_apis/accesscontrolentries/**', '_apis/accesscontrollists/**', '_apis/securityroles/**', '_apis/graph/**', '_apis/projects/**',
      '_apis/distributedtask/**', '_apis/serviceendpoint/**', '_apis/extensionmanagement/**', '_apis/userentitlements/**', '_apis/groupentitlements/**', '_apis/hooks/**', '_apis/settings/**',
    ),
    { route: '_apis/git/repositories/*/refs/**', method: 'PATCH' },
  ],
} satisfies Patterns<'azure'>;

// The values az gives an option at each use, by its long and short name: --name v w, --name=v, -x v, -xv and -x=v. az's argparse
// takes any prefix of a long name (--auto for --auto-complete), and an option with nargs takes every word up to the next option.
export function azOption(args: string[], long: string, short = ''): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') break;
    const named = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/.exec(a);
    let inline: string | undefined;
    if (named) {
      if (!long.startsWith((named[1] ?? '').toLowerCase())) continue;
      inline = named[2];
    } else if (short && a.startsWith(`-${short}`)) inline = a.length > 2 ? a.slice(2).replace(/^=/, '') : undefined;
    else continue;
    if (inline !== undefined) {
      out.push([inline]);
      continue;
    }
    const values: string[] = [];
    while (i + 1 < args.length && !/^-[A-Za-z-]/.test(args[i + 1] ?? '')) values.push(args[++i] ?? '');
    out.push(values);
  }
  return out;
}

// Whether a value is one the guard cannot read: from a file (az reads @file for any value) or filled in by the shell.
const unread = (value: string) => value.startsWith('@') || /[$`]/.test(value) || value.includes(FILLED);
// Whether a three-state flag (bare, true or false in any case) is set: any use but false.
const set = (uses: string[][]) => uses.some((v) => !v.length || v.some((x) => x.toLowerCase() !== 'false'));
// Whether tag or label values name an owner's label or one the guard cannot read. Work item tags are one text separated by ;.
const tagsRefused = (values: string[]) => values.some(unread) || ownerLabel(values.map((v) => v.replaceAll(';', ',')));
// Whether a tag or label named in a path may be a risk label: by id (a GUID), which the guard cannot resolve, by a risk label's name,
// or filled in by the shell; a path with no name below names every one.
const namedRisk = (endpoint: string, name: string | undefined) => name === undefined || endpoint.includes(FILLED) || /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/.test(name.replace(/[{}()\s]|%7b|%7d|%28|%29|%20/gi, '')) || riskLabelIn([name]);
// A work item field name as Azure DevOps matches it: case-insensitive, with or without System.
const fieldName = (name: string) => name.trim().toLowerCase().replace(/^\/?fields\//, '').replace(/^system\./, '');

// The rule of work item fields set (name and value) on an existing work item (update) or a new one, or null.
function fieldsCategory(fields: { name: string; value: string }[], update: boolean, allow: boolean) {
  const named = (name: string) => fields.filter((f) => fieldName(f.name) === name).map((f) => f.value);
  if ((fields.some((f) => unread(f.name)) || named('state').some(unread)) && held('azure-unread')) return 'azure-unread';
  // Tags set on an existing work item replace its tags, which may drop a risk label.
  if ((tagsRefused(named('tags')) || (update && named('tags').length)) && held('azure-owner-label')) return 'azure-owner-label';
  if (allow) return null;
  if (update && named('state').some((v) => v.trim().toLowerCase() === 'removed') && held('azure-removal')) return 'azure-removal';
  return update && fields.some((f) => fieldName(f.name) === 'description') && held('azure-body') ? 'azure-body' : null;
}

// The operations of a JSON patch body ({op, path, value}), also nested in a $batch request's bodies.
function patches(value: unknown): { name: string; value: string }[] {
  if (Array.isArray(value)) return value.flatMap(patches);
  if (!value || typeof value !== 'object') return [];
  const { path, from, value: set } = value as { path?: unknown; from?: unknown; value?: unknown };
  // A move or copy's from names a field it reads, and a move empties it.
  const own = [path, from].flatMap((name) => (typeof name === 'string' ? [{ name, value: typeof set === 'string' ? set : JSON.stringify(set ?? '') }] : []));
  return [...own, ...Object.values(value).flatMap(patches)];
}

// Pull request statuses that neither complete it nor leave it to complete itself (PullRequestStatus: notSet, active, abandoned).
const OPEN_STATUSES = new Set(['active', 'abandoned', 'notset', '0', '1', '2']);

// The rule of a request to Azure DevOps' REST API, or null. endpoint: the path from _apis on with its query string. fields: a
// JSON body's members, key=value; own: the body's raw text, read for JSON patches. A work item delete, a state set to Removed and a
// description edit on an existing work item pass with allow (autonomy.actions.removals).
export function azureApiCategory({ method, endpoint, fields, input, own }: ApiRequest, _command: string, allow: boolean) {
  const path = endpoint.replaceAll(FILLED, '').split(/[?#]/)[0] ?? '';
  // Split before decoding, so an encoded name stays one part.
  const parts = path.split('/').filter(Boolean).map((p) => decode(p).toLowerCase());
  parts.splice(0, parts.indexOf('_apis') + 1);
  const [area = '', resource = ''] = parts;
  const route = pathOf(['_apis', ...parts]);
  const matches = (id: keyof typeof PATTERNS) => routeIn(PATTERNS[id], method, route);
  if (matches('azure-token') && held('azure-token')) return 'azure-token';
  if (method === 'GET' || method === 'HEAD') return null;
  const values = fields.map((f) => ({ key: f.slice(0, Math.max(0, f.indexOf('='))).toLowerCase(), value: f.slice(f.indexOf('=') + 1) }));
  const named = (key: string) => values.filter((f) => f.key === key).map((f) => f.value);
  const repository = area === 'git' && resource === 'repositories';
  if (repository && parts[3] === 'pullrequests' && parts.length <= 5) {
    if ((input || named('status').some((s) => !OPEN_STATUSES.has(s.toLowerCase())) || named('autocompletesetby').length || named('completionoptions').length) && held('azure-merge')) return 'azure-merge';
    if ((input || tagsRefused(named('labels'))) && held('azure-owner-label')) return 'azure-owner-label';
  }
  if (repository && parts[3] === 'pullrequests' && parts[5] === 'labels' && (input || tagsRefused(named('name'))) && held('azure-owner-label')) return 'azure-owner-label';
  // A risk label taken off a pull request, by id or name.
  if (repository && parts[3] === 'pullrequests' && parts[5] === 'labels' && method === 'DELETE' && namedRisk(endpoint, parts[6]) && held('azure-owner-label')) return 'azure-owner-label';
  if (area === 'wit' && ['workitems', 'recyclebin'].includes(resource) && method === 'DELETE') return !allow && held('azure-removal') ? 'azure-removal' : null;
  if (area === 'wit' && (resource === 'workitems' || resource === '$batch')) {
    let body: unknown;
    try {
      body = input ? undefined : JSON.parse(own.trim());
    } catch {
      body = undefined;
    }
    if (body === undefined && held('azure-unread')) return 'azure-unread';
    // A path part holding $ names the type of a new work item (workitems/$Bug), which a POST creates; a PATCH there updates the work
    // item the shell fills in.
    return fieldsCategory(patches(body), resource === '$batch' || !(parts[2] ?? '').startsWith('$') || method === 'PATCH', allow);
  }
  if (area === 'wit' && resource === 'tags' && tagsRefused(named('name')) && held('azure-owner-label')) return 'azure-owner-label';
  // A risk tag deleted or renamed leaves every work item that carries it.
  if (area === 'wit' && resource === 'tags' && (method === 'DELETE' || input || named('name').length) && namedRisk(endpoint, parts[2]) && held('azure-owner-label')) return 'azure-owner-label';
  if (matches('azure-release') && held('azure-release')) return 'azure-release';
  if (matches('azure-dispatch') && held('azure-dispatch')) return 'azure-dispatch';
  return matches('azure-admin') && held('azure-admin') ? 'azure-admin' : null;
}

// The endpoint of a request to a path as written and its query string where it is Azure DevOps' API, else null: the path from its
// _apis part on, on any host and under any collection, as Services (dev.azure.com, *.visualstudio.com) and Server name theirs.
export function azureEndpoint(_host: string, path: string, query = ''): string | null {
  const written = path.split('/').filter(Boolean);
  const at = written.findIndex((p) => decode(p).toLowerCase() === '_apis');
  return at < 0 ? null : `/${written.slice(at).join('/')}${query}`;
}

// az devops invoke areas and resources (lower case) by what their writes do.
const INVOKE_TOKEN = new Set(['tokens', 'tokenadmin', 'token']);
const INVOKE_ADMIN = new Set(['policy', 'security', 'graph', 'core', 'distributedtask', 'serviceendpoint', 'extensionmanagement', 'memberentitlementmanagement', 'hooks', 'settings']);

// The rule of an az devops invoke call: judged by its area and resource, as its route has no path the guard reads. Its body is
// --in-file, a file, so a work item write is unread.
function invokeCategory(rest: string[], allow: boolean) {
  const value = (long: string, fallback = '') => (azOption(rest, long).flat().at(-1) ?? fallback).toLowerCase();
  const area = value('area');
  const resource = value('resource');
  const method = value('http-method', 'get').toUpperCase();
  if (INVOKE_TOKEN.has(area) && held('azure-token')) return 'azure-token';
  if (method === 'GET' || method === 'HEAD') return null;
  if (area === 'wit' && ['workitems', 'recyclebin'].includes(resource) && method === 'DELETE') return !allow && held('azure-removal') ? 'azure-removal' : null;
  if (area === 'wit' && ['workitems', '$batch', 'workitemsbatchupdate'].includes(resource) && held('azure-unread')) return 'azure-unread';
  // A pull request update may complete it or set auto-complete, and a label write may name an owner's label; other pull request
  // resources (threads, statuses, reviewers) pass, as their REST requests do.
  if (area === 'git' && resource === 'pullrequests' && held('azure-merge')) return 'azure-merge';
  // A tag write names its tag in route parameters, which may name a risk tag.
  if (((area === 'git' && ['pullrequests', 'pullrequestlabels'].includes(resource)) || (area === 'wit' && resource === 'tags')) && held('azure-owner-label')) return 'azure-owner-label';
  if ((['release', 'packaging'].includes(area) || (area === 'pipelines' && resource === 'approvals')) && held('azure-release')) return 'azure-release';
  if (((area === 'pipelines' && resource === 'runs') || (area === 'build' && resource === 'builds' && method === 'POST')) && held('azure-dispatch')) return 'azure-dispatch';
  // A ref update with PATCH locks or unlocks a branch; POST creates and deletes branches, as git push does.
  return (INVOKE_ADMIN.has(area) || (area === 'git' && (resource === 'repositories' || (resource === 'refs' && method === 'PATCH')))) && held('azure-admin') ? 'azure-admin' : null;
}

// The rule of one reading of an az call, or null. -h and --help print help in every az command.
function azJudge({ words, help, rest }: ReturnType<typeof positionals>, _command: string, allow: boolean) {
  // A word that holds a space reads as several, and one with other white space as no command.
  const path = words.join(' ').toLowerCase().split(' ').map((word) => (/\s/.test(word) ? '' : word));
  const at = (command: string) => commandIn([{ command }], path);
  if (help.size) return null;
  if (at('devops invoke')) return invokeCategory(rest, allow);
  const pr = (sub: string) => at(`repos pr ${sub}`);
  const values = (long: string, short = '') => azOption(rest, long, short).flat();
  if ((pr('create') || pr('update')) && (set(azOption(rest, 'auto-complete')) || set(azOption(rest, 'bypass-policy'))) && held('azure-merge')) return 'azure-merge';
  if (pr('update') && values('status').some((s) => !OPEN_STATUSES.has(s.toLowerCase())) && held('azure-merge')) return 'azure-merge';
  if (pr('create') && tagsRefused(values('labels').flatMap((v) => v.split(/\s+/))) && held('azure-owner-label')) return 'azure-owner-label';
  if (at('boards work-item delete')) return !allow && held('azure-removal') ? 'azure-removal' : null;
  const update = at('boards work-item update');
  if (update || at('boards work-item create')) {
    const fields = values('fields', 'f').map((f) => ({ name: f.includes('=') ? f.slice(0, f.indexOf('=')) : f, value: f.slice(f.indexOf('=') + 1) }));
    const state = values('state').map((value) => ({ name: 'State', value }));
    const description = update ? values('description', 'd').map((value) => ({ name: 'Description', value })) : [];
    const found = fieldsCategory([...fields, ...state, ...description], update, allow);
    if (found) return found;
  }
  return (['azure-token', 'azure-release', 'azure-dispatch', 'azure-admin'] as const).find((id) => held(id) && commandIn(PATTERNS[id], ['az', ...path])) ?? null;
}

// The rule of one az call (its words after az), or null. It refuses what either reading of the positionals refuses, as gh's
// judge does; az rest is judged in http.mts.
export function azCategory(args: string[], command: string, allow: boolean) {
  return azJudge(positionals(args, false), command, allow) ?? azJudge(positionals(args, true), command, allow);
}
