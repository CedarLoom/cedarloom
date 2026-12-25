// The guard's judge of Gitea and Forgejo (guard.mts): of the CLIs gt (Gitea's), fj (forgejo-cli) and tea, and of requests to the
// REST API below /api/v1 from gt api, tea api or an HTTP client (http.mts). Neither host runs quick actions, so a comment's text is not
// read; a label or issue body the guard cannot read is refused where it is set.
import { type ApiRequest, decode, optionValues, ownerLabel, positionals, riskLabelIn } from '@cedarloom/config/guard-calls';
import { FILLED, filledWrite, headerMethods, withOverride, held } from '@cedarloom/config/guard-names';
import { commandIn, commands, pathOf, type Patterns, routeIn, routes } from '@cedarloom/config/guard-patterns';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'gitea'> = {
  'gitea-merge': { ...SHARED.merge, match: 'The merge commands of gt, fj and tea, the merge route, and the dismissal of a review', examples: { refused: ['tea pulls merge 5'], passes: ['tea pulls list'] } },
  'gitea-release': { ...SHARED.release, match: 'The release and tag commands that write, their routes, and the approval of a workflow run', examples: { refused: ['tea releases create --tag v1'], passes: ['tea releases list'] } },
  'gitea-dispatch': { ...SHARED.dispatch, match: 'The commands and the route that start a workflow run', examples: { refused: ['gt workflow run ci.yml'], passes: ['gt run rerun 5'] } },
  'gitea-admin': { description: 'a Gitea or Forgejo admin operation', reason: SHARED.ownerDoes, match: 'Changes of repositories, organizations, accounts, keys, protection, secrets, variables and webhooks, and any call with sudo', examples: { refused: ['tea repos edit --private true'], passes: ['tea repos list'] } },
  'gitea-token': { description: 'a command that prints or changes a Gitea or Forgejo token or a runner registration token', reason: SHARED.ownerDoes, match: 'The sign-in commands, and the routes of tokens and runner registration', examples: { refused: ['tea logins add --token x'], passes: ['tea logins list'] } },
  'gitea-removal': { description: "a removal of a Gitea or Forgejo issue without the owner's consent (a delete)", reason: 'Ask the owner: they do it on Gitea or Forgejo, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: 'A delete of an issue', examples: { refused: ['gt issue delete 3'], passes: ['gt issue close 3'] } },
  'gitea-body': { description: 'a Gitea or Forgejo issue body edit outside `cedarloom issue edit`', reason: 'Edit it with `cedarloom issue edit <owner/repo#n> --body-file <file>`, which reads the old text and logs what changes.', match: "A write of an issue's text by another program than cedarloom", examples: { refused: ['tea issues edit 3 --description "New text"'], passes: ['tea issues edit 3 --title "New title"'] } },
  'gitea-owner-label': { ...SHARED.ownerLabel, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ['gt issue edit 3 --add-label cl:uncapped'], passes: ['gt issue edit 3 --add-label bug'] } },
};

// The patterns of each rule: commands without their aliases (GT_SUBS, TEA_GROUPS, TEA_SUBS), and routes below /api/v1. Every call one matches
// is refused; what else a rule refuses is read by the code of its judge below.
export const PATTERNS = {
  'gitea-merge': commands('gt pr merge', 'gt pr review dismiss', 'gt pr review undismiss', 'fj pr merge', 'tea pulls merge'),
  'gitea-release': [
    ...commands(
      'gt release asset upload', 'gt release asset edit', 'gt release asset delete', 'gt tag create', 'gt tag delete',
      'fj release create', 'fj release edit', 'fj release delete', 'fj tag create', 'fj tag delete',
      'tea releases create', 'tea releases edit', 'tea releases delete', 'tea releases assets create', 'tea releases assets delete',
    ),
    ...routes('repos/*/*/releases/**', 'repos/*/*/tags/**', 'repos/*/*/actions/runs/**/approve'),
  ],
  'gitea-dispatch': [
    ...commands('gt workflow run', 'fj actions dispatch', 'tea actions workflows dispatch'),
    ...routes('repos/*/*/actions/workflows/**/dispatches'),
  ],
  'gitea-admin': [
    // --sudo runs the call as another user, which an admin token allows.
    { command: 'gt', option: '--sudo' }, { command: 'gt', option: '--sudo=**' },
    ...commands(
      'gt repo edit', 'gt repo delete', 'gt repo archive', 'gt repo unarchive', 'gt repo rename', 'gt repo transfer', 'gt repo deploy-key create', 'gt repo deploy-key delete',
      'gt ssh-key create', 'gt ssh-key delete', 'gt gpg-key create', 'gt gpg-key delete', 'gt secret set', 'gt secret delete', 'gt variable set', 'gt variable delete',
      'gt branch protect', 'gt branch unprotect', 'gt tag protect', 'gt tag unprotect', 'gt runner delete', 'gt runner enable', 'gt runner disable',
      'gt org edit', 'gt org delete', 'gt org member remove', 'gt org member publicize', 'gt org member conceal', 'gt package delete', 'gt package link', 'gt package unlink',
      'fj repo delete', 'fj repo edit', 'fj repo units', 'fj repo unit', 'fj user edit', 'fj user block', 'fj user unblock', 'fj org edit', 'fj org visibility',
      'tea repos edit', 'tea repos delete', 'tea branches protect', 'tea branches unprotect', 'tea ssh-keys create', 'tea ssh-keys delete', 'tea organizations delete',
      'tea actions secrets create', 'tea actions secrets set', 'tea actions secrets edit', 'tea actions secrets delete',
      'tea actions variables create', 'tea actions variables set', 'tea actions variables edit', 'tea actions variables delete',
    ),
    ...routes(
      // The account, the instance's settings and users, teams and packages.
      'user/**', 'admin/**', 'teams/**', 'packages/**',
      'orgs/*', 'orgs/*/actions/**', 'orgs/*/hooks/**', 'orgs/*/members/**', 'orgs/*/public_members/**', 'orgs/*/teams/**', 'orgs/*/blocks/**', 'orgs/*/block/**', 'orgs/*/unblock/**', 'orgs/*/rename/**', 'orgs/*/avatar/**',
      'repos', 'repos/*', 'repos/*/*',
      'repos/*/*/branch_protections/**', 'repos/*/*/tag_protections/**', 'repos/*/*/collaborators/**', 'repos/*/*/teams/**', 'repos/*/*/hooks/**', 'repos/*/*/keys/**', 'repos/*/*/transfer/**',
      'repos/*/*/push_mirrors/**', 'repos/*/*/push_mirrors-sync/**', 'repos/*/*/avatar/**', 'repos/*/*/flags/**', 'repos/*/*/convert/**',
      'repos/*/*/actions/secrets/**', 'repos/*/*/actions/variables/**', 'repos/*/*/actions/runners/**',
    ),
    { route: 'orgs/*/repos/**', method: 'DELETE' },
  ],
  'gitea-token': [
    ...commands('gt runner token', 'tea logins create', 'tea logins edit', 'tea logins delete', 'tea logins default', 'tea logins oauth-refresh', 'tea logins helper', 'tea logout'),
    ...routes('users/*/tokens/**', 'admin/**/tokens/**'),
  ],
  'gitea-removal': commands('gt issue delete', 'gt pr delete'),
} satisfies Patterns<'gitea'>;

// Whether label values set an owner's label or one the guard cannot read: a value the shell fills in ($ or a backtick), a label by
// id, which the guard cannot resolve to a name, or a name of ownerLabel's. gt reads a label list as one CSV record and drops a repo:
// or org: prefix; a JSON list ([3, "bug"]) reads as its items.
function labelsRefused(values: string[]) {
  const names = values.flatMap((v) => v.replace(/["[\]]/g, '').split(',')).map((n) => n.trim().replace(/^(repo|org):/i, ''));
  return values.some((v) => /[$`]/.test(v) || v.includes(FILLED)) || names.some((n) => /^\d+$/.test(n)) || ownerLabel(names);
}
// Whether label values taken off may name a risk label: a risk label's name or one the shell fills in (riskLabelIn), or a label by id.
const labelsRemoved = (values: string[]) => riskLabelIn(values.map((v) => v.replace(/["[\]]/g, '').replace(/(^|,)\s*(repo|org):/gi, '$1'))) || values.some((v) => v.split(',').some((n) => /^\s*\d+\s*$/.test(n)));

// The rule of a request to Gitea's or Forgejo's API, or null. endpoint: a path below /api/v1 with its query string, a URL, or
// another /api/ root (/api/packages). Fields come from the body and the query string. Unless allow (autonomy.actions.removals), an issue delete
// and an issue body edit, also from input, are refused; labels set on an issue or pull request write are refused where they name an
// owner's label, an id or a value the guard cannot read, or come from input on an existing one (a new issue's labels from input pass,
// as for gh); a risk label taken off, labels replaced, and a label renamed or deleted are refused.
export function giteaApiCategory({ method, endpoint, fields, input }: ApiRequest, _command: string, allow: boolean) {
  const written = endpoint.replaceAll(FILLED, '').replace(/^https?:\/\/[^/]+/i, '').split('#')[0] ?? '';
  const at = written.indexOf('?');
  const query = at < 0 ? [] : [...new URLSearchParams(written.slice(at))];
  // Split before decoding, so an encoded name stays one part.
  const parts = (at < 0 ? written : written.slice(0, at)).split('/').filter(Boolean).map((p) => decode(p).toLowerCase());
  const api = parts.findIndex((p, k) => p === 'api' && parts[k + 1] === 'v1');
  if (api >= 0) parts.splice(0, api + 2);
  else if (parts[0] === 'api') parts.splice(0, 1);
  const values = [...fields, ...query.map(([k, v]) => `${k}=${v}`)].map((f) => {
    const eq = f.indexOf('=');
    return eq < 0 ? { key: f.replace(/\[\]$/, ''), value: '' } : { key: f.slice(0, eq).replace(/\[\]$/, ''), value: f.slice(eq + 1) };
  });
  const named = (key: string) => values.filter((f) => f.key === key).map((f) => f.value);
  // A runner registration token, which any method prints, and the token of the request (Gitea's /token).
  if ((/^(repos\/[^/]+\/[^/]+|orgs\/[^/]+|user|admin)\/(actions\/)?runners\/registration-token$/.test(parts.join('/')) || parts[0] === 'token') && held('gitea-token')) return 'gitea-token';
  // sudo runs the request as another user, which an admin token allows.
  if (named('sudo').length && held('gitea-admin')) return 'gitea-admin';
  if (filledWrite(method, endpoint) && held('api-path-unread')) return 'api-path-unread';
  if (method === 'GET' || method === 'HEAD') return null;
  const route = pathOf(parts);
  const matches = (id: keyof typeof PATTERNS) => routeIn(PATTERNS[id], method, route);
  if (matches('gitea-token') && held('gitea-token')) return 'gitea-token';
  // Project workflows add labels by id.
  const project = parts[0] === 'repos' ? 3 : parts[0] === 'orgs' ? 2 : parts[0] === 'user' ? 1 : -1;
  if (project > 0 && parts[project] === 'projects' && parts[project + 2] === 'workflows' && held('gitea-owner-label')) return 'gitea-owner-label';
  if (parts[0] === 'orgs' && parts[2] === 'labels' && (method === 'DELETE' || (method === 'PATCH' && (input || named('name').length))) && held('gitea-owner-label')) return 'gitea-owner-label';
  const admin = matches('gitea-admin') && held('gitea-admin') ? 'gitea-admin' : null;
  if (parts[0] !== 'repos') return admin;
  const [first, second, third] = parts.slice(3);
  // An issue's part: any but a word, as Gitea reads +6 as issue 6, and one the shell fills in.
  const number = (second !== undefined && !/^[a-z_-]+$/.test(second)) || endpoint.includes(FILLED);
  if (first === 'pulls' && number && (third === 'merge' || (third === 'reviews' && ['dismissals', 'undismissals'].includes(parts[7] ?? ''))) && held('gitea-merge')) return 'gitea-merge';
  if (matches('gitea-release') && held('gitea-release')) return 'gitea-release';
  if (matches('gitea-dispatch') && held('gitea-dispatch')) return 'gitea-dispatch';
  if (first === 'issues' || first === 'pulls') {
    const itself = number && parts.length === 5;
    if (!allow && first === 'issues' && itself && method === 'DELETE' && held('gitea-removal')) return 'gitea-removal';
    if (!allow && first === 'issues' && itself && (input || named('body').length) && held('gitea-body')) return 'gitea-body';
    if ((parts.length === 4 || itself || (number && third === 'labels')) && ((input && parts.length > 4) || labelsRefused(named('labels'))) && held('gitea-owner-label')) return 'gitea-owner-label';
    // A risk label taken off, by id (which may name one) or name, or every label (a DELETE of labels); and labels replaced (a PUT of
    // labels, labels on an existing one's edit), which may drop one.
    const label = parts[6] ?? '';
    if (number && third === 'labels' && (method === 'PUT' || (method === 'DELETE' && (parts.length !== 7 || endpoint.includes(FILLED) || /^\d+$/.test(label) || riskLabelIn([label])))) && held('gitea-owner-label')) return 'gitea-owner-label';
    if (itself && method !== 'DELETE' && named('labels').length && held('gitea-owner-label')) return 'gitea-owner-label';
  }
  // A label renamed, to an owner's label or away from a risk label, or deleted: Gitea names it by id, which may name a risk label, so
  // either is refused; a rename to an owner's label also puts it on every issue and pull request that carries the label.
  if (first === 'labels' && (method === 'DELETE' || (method === 'PATCH' && (input || named('name').length))) && held('gitea-owner-label')) return 'gitea-owner-label';
  return admin;
}

// The endpoint of a request to a path as written and its query string where it is Gitea's or Forgejo's API, else null: below /api/v1/
// on any host and under any relative root, as a self-hosted instance may have any name.
export function giteaEndpoint(_host: string, path: string, query = ''): string | null {
  const written = path.split('/').filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === 'api' && parts[k + 1] === 'v1' && k + 2 < parts.length);
  return at < 0 ? null : `/${written.slice(at).join('/')}${query}`;
}

// The options of an api command: the method; string fields; typed fields, unread from a file (@); a raw body, unread from a file or
// stdin (@) and read as JSON fields otherwise; a body read from a file; and the other options that take a value.
type ApiOptions = { method: RegExp; raw: RegExp; typed: RegExp; body: RegExp | null; input: RegExp | null; values: Set<string> };

// The requests of a gt or tea api call: one for each positional word, so an option value the judge does not know never hides the
// endpoint. A typed JSON list or object (-F labels='[3]') reads as its items, as http.mts reads a body's.
function apiRequests(args: string[], o: ApiOptions): ApiRequest[] {
  let method = '';
  let input = false;
  const endpoints: string[] = [];
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    // -i, a switch of both api commands, may stand bundled before another short option.
    const a = (args[i] ?? '').replace(/^-i+(?=[A-Za-z])/, '-');
    const take = (m: RegExpExecArray) => m[1] ?? args[++i] ?? '';
    let m: RegExpExecArray | null;
    if ((m = o.method.exec(a))) method = take(m).toUpperCase();
    else if ((m = o.raw.exec(a))) fields.push(take(m));
    else if ((m = o.typed.exec(a))) {
      const value = take(m);
      if (/^[^=]*=@/.test(value)) input = true;
      fields.push(value);
    } else if (o.body && (m = o.body.exec(a))) {
      const value = take(m);
      let parsed: unknown;
      try {
        parsed = value.startsWith('@') ? undefined : JSON.parse(value);
      } catch {
        parsed = undefined;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fields.push(...Object.entries(parsed).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`));
      else input = true;
    } else if (o.input && (m = o.input.exec(a))) {
      take(m);
      input = true;
    } else if (o.values.has(a)) i++;
    else if (!a.startsWith('-')) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? 'POST' : 'GET');
  return withOverride(endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread: input, own: args.join(' ') })), headerMethods(args));
}

// The api options of gt (gh's: -F typed, -f raw, --input) and of tea (-F/--Field typed, -f/--field string, -d/--data a raw body).
const GT_API: ApiOptions = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--raw-field)(?:=?(.+))?$/, typed: /^(?:-F|--field)(?:=?(.+))?$/, body: null, input: /^--input(?:=(.+))?$/, values: new Set(['-H', '--header', '--output-file', '--host', '--user', '--sudo', '-R', '--repo', '--cwd', '--remote', '--json', '-q', '--jq', '--template', '--csv', '--max-pages']) };
const TEA_API: ApiOptions = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--field)(?:=?(.+))?$/, typed: /^(?:-F|--Field)(?:=?(.+))?$/, body: /^(?:-d|--data)(?:=?(.+))?$/, input: null, values: new Set(['-H', '--header', '-o', '--output', '-l', '--login', '-r', '--repo', '-R', '--remote']) };

// The rule of an api call, or null: the first refused request's.
function apiCategory(rest: string[], options: ApiOptions, command: string, allow: boolean) {
  for (const request of apiRequests(rest, options)) {
    const found = giteaApiCategory(request, command, allow);
    if (found) return found;
  }
  return null;
}

// gt's own aliases: every delete is also rm; create is also add (keys) and new.
const GT_SUBS: Record<string, string> = { rm: 'delete', add: 'create', new: 'create', public: 'publicize', private: 'conceal' };
const READS = ['list', 'ls', 'view'];
// gt's one-letter switches (draft, editor, fill, web, yes), which may stand bundled before an option with a value.
const GT_BOOLS = 'defwy';

// The rule of one reading of a gt call, or null. -h and --help print help in every gt command.
function gtJudge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const [group = '', s = '', t = ''] = words;
  const sub = GT_SUBS[s] ?? s;
  const third = GT_SUBS[t] ?? t;
  if (help.size) return null;
  const matches = (id: keyof typeof PATTERNS) => commandIn(PATTERNS[id], ['gt', group, sub, third], rest);
  if (matches('gitea-admin') && held('gitea-admin')) return 'gitea-admin';
  if (group === 'api') return apiCategory(rest, GT_API, command, allow);
  if (matches('gitea-merge') && held('gitea-merge')) return 'gitea-merge';
  if ((matches('gitea-release') || (group === 'release' && !['', 'asset', 'list', 'ls', 'view', 'download'].includes(sub))) && held('gitea-release')) return 'gitea-release';
  if (matches('gitea-dispatch') && held('gitea-dispatch')) return 'gitea-dispatch';
  if ((matches('gitea-token') || (group === 'auth' && !['', 'status'].includes(sub))) && held('gitea-token')) return 'gitea-token';
  if (!allow && matches('gitea-removal') && held('gitea-removal')) return 'gitea-removal';
  if (['issue', 'pr'].includes(group) && ((sub === 'create' && labelsRefused(optionValues(rest, 'l', 'label', GT_BOOLS))) || (sub === 'edit' && labelsRefused([...optionValues(rest, '', 'add-label'), ...optionValues(rest, '', 'set-labels')]))) && held('gitea-owner-label')) return 'gitea-owner-label';
  // A risk label taken off (--remove-label), or labels replaced (--set-labels), which may drop one.
  if (['issue', 'pr'].includes(group) && sub === 'edit' && (optionValues(rest, '', 'set-labels').length || labelsRemoved(optionValues(rest, '', 'remove-label'))) && held('gitea-owner-label')) return 'gitea-owner-label';
  // A risk label renamed or deleted leaves every issue and pull request that carries it.
  if (group === 'label' && ['edit', 'delete'].includes(sub) && riskLabelIn([words[2] || FILLED]) && held('gitea-owner-label')) return 'gitea-owner-label';
  if (((group === 'label' && sub === 'edit' && labelsRefused(optionValues(rest, 'n', 'name', GT_BOOLS))) || (group === 'project' && sub === 'workflow' && labelsRefused(optionValues(rest, '', 'add-label')))) && held('gitea-owner-label')) return 'gitea-owner-label';
  const editor = rest.some((a) => /^--editor(=(true|t|1))?$/i.test(a) || new RegExp(`^-[${GT_BOOLS}]*e[${GT_BOOLS}]*$`).test(a));
  if (!allow && group === 'issue' && sub === 'edit' && (editor || optionValues(rest, 'b', 'body', GT_BOOLS).length || optionValues(rest, 'F', 'body-file', GT_BOOLS).length) && held('gitea-body')) return 'gitea-body';
  const admin =
    (group === 'webhook' && sub !== '' && !READS.includes(sub)) ||
    (group === 'team' && sub !== '' && !READS.includes(sub) && !READS.includes(third)) ||
    (group === 'admin' && sub !== '' && !words.slice(1).some((w) => READS.includes(w)));
  return admin && held('gitea-admin') ? 'gitea-admin' : null;
}

// The rule of one gt call (its words after gt), or null. It refuses what either reading refuses, as gh's judge does.
export function gtCategory(args: string[], command: string, allow: boolean) {
  return gtJudge(positionals(args, false), command, allow) ?? gtJudge(positionals(args, true), command, allow);
}

// The rule of one reading of an fj call, or null. fj takes optional positionals before a subcommand (fj pr edit [<n>] labels),
// so a subcommand is any later word.
function fjJudge({ words, help, rest }: ReturnType<typeof positionals>, _command: string, allow: boolean) {
  const [group = '', sub = ''] = words;
  const later = (...names: string[]) => words.slice(2).some((w) => names.includes(w));
  if (help.size) return null;
  const matches = (id: keyof typeof PATTERNS) => commandIn(PATTERNS[id], ['fj', group, sub]);
  if (matches('gitea-merge') && held('gitea-merge')) return 'gitea-merge';
  if ((matches('gitea-release') || (group === 'release' && sub === 'asset' && later('create', 'delete'))) && held('gitea-release')) return 'gitea-release';
  if (matches('gitea-dispatch') && held('gitea-dispatch')) return 'gitea-dispatch';
  if (group === 'auth' && !['', 'list'].includes(sub) && held('gitea-token')) return 'gitea-token';
  if (['issue', 'pr'].includes(group) && sub === 'edit' && later('labels') && (labelsRefused(optionValues(rest, 'a', 'add')) || labelsRemoved(optionValues(rest, 'r', 'rm'))) && held('gitea-owner-label')) return 'gitea-owner-label';
  // fj names a label to edit or delete by id, which may name a risk label, so a rename or a delete is refused.
  if (group === 'repo' && ['labels', 'label'].includes(sub) && (later('delete') || (later('edit') && optionValues(rest, 'n', 'name').length)) && held('gitea-owner-label')) return 'gitea-owner-label';
  if (group === 'org' && sub === 'label' && (later('delete') || (later('edit') && optionValues(rest, 'n', 'new-name', 'e').length)) && held('gitea-owner-label')) return 'gitea-owner-label';
  if (!allow && group === 'issue' && sub === 'edit' && later('body') && held('gitea-body')) return 'gitea-body';
  const admin =
    matches('gitea-admin') ||
    (group === 'actions' && ['secrets', 'variables'].includes(sub) && later('create', 'delete')) ||
    (group === 'user' && ['key', 'gpg'].includes(sub) && later('upload', 'delete')) ||
    (group === 'org' && sub === 'team' && !later('list', 'view'));
  return admin && held('gitea-admin') ? 'gitea-admin' : null;
}

// The rule of one fj call (its words after fj), or null.
export function fjCategory(args: string[], command: string, allow: boolean) {
  return fjJudge(positionals(args, false), command, allow) ?? fjJudge(positionals(args, true), command, allow);
}

// tea's aliases of its groups and of their commands (tea's cmd/*.go, Aliases).
const TEA_GROUPS: Record<string, string> = { release: 'releases', r: 'releases', pull: 'pulls', pr: 'pulls', login: 'logins', repo: 'repos', branch: 'branches', b: 'branches', organization: 'organizations', org: 'organizations', 'ssh-key': 'ssh-keys', a: 'admin', webhook: 'webhooks', hooks: 'webhooks', hook: 'webhooks', action: 'actions', issue: 'issues', i: 'issues', label: 'labels' };
const TEA_SUBS: Record<string, string> = { c: 'create', add: 'create', new: 'create', n: 'create', e: 'edit', update: 'edit', u: 'edit', rm: 'delete', remove: 'delete', m: 'merge', asset: 'assets', a: 'assets', P: 'protect', U: 'unprotect', trigger: 'dispatch', run: 'dispatch', 'git-credential': 'helper', workflow: 'workflows', secret: 'secrets', variable: 'variables', vars: 'variables', var: 'variables', user: 'users' };

// tea's options as one form: urfave takes one or two dashes before any name, so -labels and --L read as --labels and -L.
const teaArgs = (args: string[]) => args.map((a) => a.replace(/^--?([A-Za-z][\w-]*)(?==|$)/, (_, name: string) => (name.length === 1 ? `-${name}` : `--${name}`)));

// The rule of one reading of a tea call, or null.
function teaJudge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const [g = '', s = '', t = ''] = words;
  const group = TEA_GROUPS[g] ?? g;
  const sub = group === 'ssh-keys' && s === 't' ? 'create' : (TEA_SUBS[s] ?? s);
  const third = TEA_SUBS[t] ?? t;
  if (help.size) return null;
  if (group === 'api') return apiCategory(rest, TEA_API, command, allow);
  const matches = (id: keyof typeof PATTERNS) => commandIn(PATTERNS[id], ['tea', group, sub, third]);
  if (matches('gitea-merge') && held('gitea-merge')) return 'gitea-merge';
  if (matches('gitea-release') && held('gitea-release')) return 'gitea-release';
  if (matches('gitea-dispatch') && held('gitea-dispatch')) return 'gitea-dispatch';
  if (matches('gitea-token') && held('gitea-token')) return 'gitea-token';
  if (['issues', 'pulls'].includes(group) && ((sub === 'create' && labelsRefused(optionValues(rest, 'L', 'labels'))) || (sub === 'edit' && (labelsRefused(optionValues(rest, 'L', 'add-labels')) || labelsRemoved(optionValues(rest, '', 'remove-labels'))))) && held('gitea-owner-label')) return 'gitea-owner-label';
  // tea names a label to update or delete by --id, which may name a risk label, so a rename or a delete is refused.
  if (group === 'labels' && (sub === 'delete' || (sub === 'edit' && optionValues(rest, '', 'name').length)) && held('gitea-owner-label')) return 'gitea-owner-label';
  // An edit without options opens an editor for the description.
  if (!allow && group === 'issues' && sub === 'edit' && (!rest.some((a) => a.startsWith('-')) || optionValues(rest, 'd', 'description').length || optionValues(rest, '', 'description-file').length) && held('gitea-body')) return 'gitea-body';
  const admin =
    matches('gitea-admin') ||
    (group === 'admin' && sub !== '' && !words.slice(1).some((w) => ['list', 'ls'].includes(w))) ||
    (group === 'webhooks' && sub !== '' && !['list', 'ls'].includes(sub));
  return admin && held('gitea-admin') ? 'gitea-admin' : null;
}

// The rule of one tea call (its words after tea), or null.
export function teaCategory(args: string[], command: string, allow: boolean) {
  const read = teaArgs(args);
  return teaJudge(positionals(read, false), command, allow) ?? teaJudge(positionals(read, true), command, allow);
}
