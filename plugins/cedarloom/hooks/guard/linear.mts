// The guard's judge of Linear (http.mts): its GraphQL API at api.linear.app, which curl, wget and HTTPie reach, as Linear has no CLI of
// its own. Mutations are read by name in the request's text, its variables included, as the guard cannot resolve ids: a state or label
// id may name a canceled state or an owner's label, so either is refused. Linear has no consent label, so a removal or description
// edit needs allowRemovals.
import { LABEL, LN_ADMIN, LN_BODY, LN_REMOVAL, UNREAD } from './categories.mts';
import { ownerLabel, type ApiRequest } from './github.mts';
import { unescape } from './gitlab.mts';

// Mutations whose names start so change webhooks, integrations, teams, members, workflow states, API keys, OAuth clients, roles or the
// workspace.
const ADMIN = /\b(webhook|integration|team|user|workflowState|apiKey|oauthClient|organization|role)[A-Z]\w*\s*\(/;

// The category of a request to Linear's API, or null. own: the GraphQL query and the body's raw text, variables included.
export function linearApiCategory({ method, endpoint, unread, own }: ApiRequest, _command: string, allow: boolean) {
  if (endpoint.startsWith('/oauth')) return method === 'GET' || method === 'HEAD' ? null : LN_ADMIN;
  if (unread) return UNREAD;
  const text = unescape(own);
  if (!/\bmutation\b/.test(text)) return null;
  // Label ids the guard cannot resolve to names, and a label renamed to an owner's label.
  if (/\b(issueAddLabel|labelIds|addedLabelIds)\b/.test(text)) return LABEL;
  if (/\bissueLabelUpdate\b/.test(text) && ownerLabel(text.match(/cl:[\w-]+/g) ?? [], allow)) return LABEL;
  if (ADMIN.test(text)) return LN_ADMIN;
  if (allow) return null;
  if (/\b(issueDelete|issueArchive|stateId)\b/.test(text) || (/\bissueRelation(Create|Update)\b/.test(text) && /\bduplicate\b/.test(text))) return LN_REMOVAL;
  return /\bissue(Batch)?Update\b/.test(text) && /\bdescription(Data)?\b/.test(text) ? LN_BODY : null;
}

// The endpoint of a request to Linear's API host, or null for any other host.
export const linearEndpoint = (host: string, path: string, query = '') => (host === 'api.linear.app' ? `${path}${query}` : null);
