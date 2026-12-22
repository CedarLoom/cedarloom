import { LABEL, LN_ADMIN, LN_BODY, LN_REMOVAL, UNREAD } from "./categories.mjs";
import { holdsOwnerLabel } from "./github.mjs";
import { unescape } from "./gitlab.mjs";
const IGNORED = String.raw`(?:[\s,\uFEFF]|#[^\n\r]*)*`;
const ADMIN = new RegExp(String.raw`\b(webhook|integration|team|user|workflowState|apiKey|oauthClient|organization|role)[A-Z]\w*${IGNORED}[({]`);
const field = (name) => new RegExp(String.raw`\b${name}${IGNORED}:`);
const keys = (value) => value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => [...Array.isArray(value) ? [] : [k], ...keys(v)]) : [];
function linearApiCategory({ method, endpoint, fields, unread, own, query }, _command, allow) {
  if (endpoint.startsWith("/oauth")) return method === "GET" || method === "HEAD" ? null : LN_ADMIN;
  if (unread || fields.some((f) => /^variables\W/.test(f) && !f.startsWith("variables="))) return UNREAD;
  const variables = fields.filter((f) => f.startsWith("variables=")).flatMap((f) => {
    try {
      return keys(JSON.parse(f.slice("variables=".length))).map((k) => `${k}:`);
    } catch {
      return [f];
    }
  });
  const text = `${unescape(query ?? own)} ${variables.join(" ")}`;
  if (!/\bmutation\b/.test(text)) return null;
  if (/\b(issueAddLabel|labelIds|addedLabelIds|removedLabelIds|issueRemoveLabel|issueLabelDelete)\b/.test(text)) return LABEL;
  if (/\bissueLabelUpdate\b/.test(text) && (field("name").test(text) || holdsOwnerLabel(`${unescape(own)} ${text}`))) return LABEL;
  if (ADMIN.test(text)) return LN_ADMIN;
  if (allow) return null;
  if (/\b(issueDelete|issueArchive)\b/.test(text) || field("stateId").test(text) || /\bissueRelation(Create|Update)\b/.test(text) && /\bduplicate\b/.test(unescape(own))) return LN_REMOVAL;
  return /\bissue(Batch)?Update\b/.test(text) && /\bdescription(Data)?\b/.test(text) ? LN_BODY : null;
}
const linearEndpoint = (host, path, query = "") => host === "api.linear.app" ? `${path}${query}` : null;
export {
  linearApiCategory,
  linearEndpoint
};
