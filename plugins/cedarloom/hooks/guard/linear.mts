// The guard's judge of Linear (http.mts): its GraphQL API at api.linear.app, which curl, wget and HTTPie reach, as Linear has no CLI of
// its own. Mutations are read by name in the request's text, its variables included, as the guard cannot resolve ids: a state or label
// id may name a canceled state or an owner's label, so either is refused. Linear has no consent label, so a removal or description
// edit needs actions.removals to pass it.
import { LABEL, LN_ADMIN, LN_BODY, LN_REMOVAL, UNREAD } from './categories.mts';
import { holdsOwnerLabel, type ApiRequest } from './github.mts';
import { unescape } from './gitlab.mts';

// GraphQL's ignored tokens between a name and what follows it: white space, commas and comments.
const IGNORED = String.raw`(?:[\s,\uFEFF]|#[^\n\r]*)*`;
// Mutations whose names start so change webhooks, integrations, teams, members, workflow states, API keys, OAuth clients, roles or the
// workspace: a field with arguments or a selection, not an input field such as teamId.
const ADMIN = new RegExp(String.raw`\b(webhook|integration|team|user|workflowState|apiKey|oauthClient|organization|role)[A-Z]\w*${IGNORED}[({]`);
// An argument or input field: stateId: in the query or a variables member.
const field = (name: string) => new RegExp(String.raw`\b${name}${IGNORED}:`);

// The member names of a JSON value, nested ones included.
const keys = (value: unknown): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [...(Array.isArray(value) ? [] : [k]), ...keys(v)]) : []);

// The category of a request to Linear's API, or null. query: the GraphQL query, read whole, its strings too, so a comment's text can
// refuse it; fields: the body's members, of whose variables the names count as input fields, and variables the guard cannot decode
// (HTTPie's variables[input][x]=) leave it unread; own: the query and the body's raw text, read for label names.
export function linearApiCategory({ method, endpoint, fields, unread, own, query }: ApiRequest, _command: string, allow: boolean) {
  if (endpoint.startsWith('/oauth')) return method === 'GET' || method === 'HEAD' ? null : LN_ADMIN;
  if (unread || fields.some((f) => /^variables\W/.test(f) && !f.startsWith('variables='))) return UNREAD;
  const variables = fields.filter((f) => f.startsWith('variables=')).flatMap((f) => {
    try { return keys(JSON.parse(f.slice('variables='.length))).map((k) => `${k}:`); } catch { return [f]; }
  });
  const text = `${unescape(query ?? own)} ${variables.join(' ')}`;
  if (!/\bmutation\b/.test(text)) return null;
  // Label ids the guard cannot resolve to names, added, set, taken off or deleted, which may name an owner's or a risk label; a label
  // renamed to an owner's label, or any rename, as the label it renames is an id that may name a risk label.
  if (/\b(issueAddLabel|labelIds|addedLabelIds|removedLabelIds|issueRemoveLabel|issueLabelDelete)\b/.test(text)) return LABEL;
  if (/\bissueLabelUpdate\b/.test(text) && (field('name').test(text) || holdsOwnerLabel(`${unescape(own)} ${text}`))) return LABEL;
  if (ADMIN.test(text)) return LN_ADMIN;
  if (allow) return null;
  if (/\b(issueDelete|issueArchive)\b/.test(text) || field('stateId').test(text) || (/\bissueRelation(Create|Update)\b/.test(text) && /\bduplicate\b/.test(unescape(own)))) return LN_REMOVAL;
  return /\bissue(Batch)?Update\b/.test(text) && /\bdescription(Data)?\b/.test(text) ? LN_BODY : null;
}

// The endpoint of a request to Linear's API host, or null for any other host.
export const linearEndpoint = (host: string, path: string, query = '') => (host === 'api.linear.app' ? `${path}${query}` : null);
