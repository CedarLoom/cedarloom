// The guard's judge of Linear (http.mts): its GraphQL API at api.linear.app, which curl, wget and HTTPie reach, as Linear has no CLI of
// its own. Mutations are read by name in the request's text, its variables included, as the guard cannot resolve ids: a state or label
// id may name a canceled state or an owner's label, so either is refused. Linear has no consent label, so a removal or description
// edit needs autonomy.actions.removals to pass it.
import { type ApiRequest, holdsOwnerLabel, unescape } from '@cedarloom/config/guard-calls';
import { held } from '@cedarloom/config/guard-names';
import { mutationIn, mutations, type Patterns, routeIn, routes } from '@cedarloom/config/guard-patterns';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'linear'> = {
  'linear-admin': { description: 'a Linear admin operation or token (webhooks, integrations, teams, members, workflow states, API keys, OAuth)', reason: SHARED.ownerDoes, match: 'The mutations of webhooks, integrations, teams, members, workflow states and API keys, and the OAuth routes', examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { webhookCreate(input: {url: "https://example.com", teamId: "t"}) { success } }'`], passes: ["http POST https://api.linear.app/graphql query='{ webhooks { nodes { id } } }'"] } },
  'linear-removal': { description: "a removal of a Linear issue without the owner's consent (a delete, an archive, a duplicate relation or a state change)", reason: 'Ask the owner: they do it on Linear, or the owner sets autonomy.actions.removals to notify or allow in the user config.', match: 'A delete, an archive, a duplicate relation and a change of state', examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueDelete(id: "A-1") { success } }'`], passes: [`http POST https://api.linear.app/graphql query='{ issue(id: "A-1") { title } }'`] } },
  'linear-body': { description: 'a Linear issue description edit outside `cedarloom issue edit`', reason: 'Edit it with `cedarloom issue edit <KEY-n> --body-file <file>`, which reads the old text and logs what changes.', match: "A write of an issue's description by another program than cedarloom", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueUpdate(id: "A-1", input: {description: "New text"}) { success } }'`], passes: [`http POST https://api.linear.app/graphql query='mutation { issueUpdate(id: "A-1", input: {title: "New title"}) { success } }'`] } },
  'linear-owner-label': { ...SHARED.ownerLabel, match: "A label change by the API, which names labels by id", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueAddLabel(id: "A-1", labelId: "l") { success } }'`], passes: [`http POST https://api.linear.app/graphql query='mutation { issueCreate(input: {teamId: "t", title: "x"}) { success } }'`] } },
};

// The patterns of each rule. Every call one matches is refused; what else a rule refuses is read by the code of its judge below.
export const PATTERNS = {
  'linear-admin': routes('/oauth**'),
  'linear-owner-label': mutations('issueAddLabel', 'issueRemoveLabel', 'issueLabelDelete'),
  'linear-removal': mutations('issueDelete', 'issueArchive'),
} satisfies Patterns<'linear'>;

// GraphQL's ignored tokens between a name and what follows it: white space, commas and comments.
const IGNORED = String.raw`(?:[\s,\uFEFF]|#[^\n\r]*)*`;
// Mutations whose names start so change webhooks, integrations, teams, members, workflow states, API keys, OAuth clients, roles or the
// workspace: a field with arguments or a selection, not an input field such as teamId.
const ADMIN = new RegExp(String.raw`\b(webhook|integration|team|user|workflowState|apiKey|oauthClient|organization|role)[A-Z]\w*${IGNORED}[({]`);
// An argument or input field: stateId: in the query or a variables member.
const field = (name: string) => new RegExp(String.raw`\b${name}${IGNORED}:`);

// The member names of a JSON value, nested ones included.
const keys = (value: unknown): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [...(Array.isArray(value) ? [] : [k]), ...keys(v)]) : []);

// The rule of a request to Linear's API, or null. query: the GraphQL query, read whole, its strings too, so a comment's text can
// refuse it; fields: the body's members, of whose variables the names count as input fields, and variables the guard cannot decode
// (HTTPie's variables[input][x]=) leave it unread; own: the query and the body's raw text, read for label names.
export function linearApiCategory({ method, endpoint, fields, unread, own, query }: ApiRequest, _command: string, allow: boolean) {
  if (routeIn(PATTERNS['linear-admin'], method, endpoint) && held('linear-admin')) return 'linear-admin';
  if (endpoint.startsWith('/oauth')) return null;
  if ((unread || fields.some((f) => /^variables\W/.test(f) && !f.startsWith('variables='))) && held('graphql-unread')) return 'graphql-unread';
  const variables = fields.filter((f) => f.startsWith('variables=')).flatMap((f) => {
    try { return keys(JSON.parse(f.slice('variables='.length))).map((k) => `${k}:`); } catch { return [f]; }
  });
  const text = `${unescape(query ?? own)} ${variables.join(' ')}`;
  if (!/\bmutation\b/.test(text)) return null;
  // Label ids the guard cannot resolve to names, added, set, taken off or deleted, which may name an owner's or a risk label; a label
  // renamed to an owner's label, or any rename, as the label it renames is an id that may name a risk label.
  if ((mutationIn(PATTERNS['linear-owner-label'], [text]) || /\b(labelIds|addedLabelIds|removedLabelIds)\b/.test(text)) && held('linear-owner-label')) return 'linear-owner-label';
  if (/\bissueLabelUpdate\b/.test(text) && (field('name').test(text) || holdsOwnerLabel(`${unescape(own)} ${text}`)) && held('linear-owner-label')) return 'linear-owner-label';
  if (ADMIN.test(text) && held('linear-admin')) return 'linear-admin';
  if (allow) return null;
  if ((mutationIn(PATTERNS['linear-removal'], [text]) || field('stateId').test(text) || (/\bissueRelation(Create|Update)\b/.test(text) && /\bduplicate\b/.test(unescape(own)))) && held('linear-removal')) return 'linear-removal';
  return /\bissue(Batch)?Update\b/.test(text) && /\bdescription(Data)?\b/.test(text) && held('linear-body') ? 'linear-body' : null;
}

// The endpoint of a request to Linear's API host, or null for any other host.
export const linearEndpoint = (host: string, path: string, query = '') => (host === 'api.linear.app' ? `${path}${query}` : null);
