import {
  mutationIn,
  mutations,
  routeIn,
  routes
} from "./ZAZX7EUI.mjs";
import {
  holdsOwnerLabel,
  unescape
} from "./X2RYVQ2E.mjs";
import {
  SHARED,
  held
} from "./AMTL4OBL.mjs";
import "./HAMG266I.mjs";
import "./TJMKJAY3.mjs";
import "./RW6HHC7D.mjs";
import "./IVGHOCES.mjs";
import "./GWAHV7Q7.mjs";
import "./GSE6EHR3.mjs";

// node_modules/@cedarloom/tracker-linear/src/guard.mjs
var TEXTS = {
  "linear-admin": { description: "a Linear admin operation or token (webhooks, integrations, teams, members, workflow states, API keys, OAuth)", reason: SHARED.ownerDoes, match: "The mutations of webhooks, integrations, teams, members, workflow states and API keys, and the OAuth routes", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { webhookCreate(input: {url: "https://example.com", teamId: "t"}) { success } }'`], passes: ["http POST https://api.linear.app/graphql query='{ webhooks { nodes { id } } }'"] } },
  "linear-removal": { description: "a removal of a Linear issue without the owner's consent (a delete, an archive, a duplicate relation or a state change)", reason: "Ask the owner: they do it on Linear, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A delete, an archive, a duplicate relation and a change of state", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueDelete(id: "A-1") { success } }'`], passes: [`http POST https://api.linear.app/graphql query='{ issue(id: "A-1") { title } }'`] } },
  "linear-body": { description: "a Linear issue description edit outside `cedarloom issue edit`", reason: "Edit it with `cedarloom issue edit <KEY-n> --body-file <file>`, which reads the old text and logs what changes.", match: "A write of an issue's description by another program than cedarloom", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueUpdate(id: "A-1", input: {description: "New text"}) { success } }'`], passes: [`http POST https://api.linear.app/graphql query='mutation { issueUpdate(id: "A-1", input: {title: "New title"}) { success } }'`] } },
  "linear-owner-label": { ...SHARED.ownerLabel, match: "A label change by the API, which names labels by id", examples: { refused: [`http POST https://api.linear.app/graphql query='mutation { issueAddLabel(id: "A-1", labelId: "l") { success } }'`], passes: [`http POST https://api.linear.app/graphql query='mutation { issueCreate(input: {teamId: "t", title: "x"}) { success } }'`] } }
};
var PATTERNS = {
  "linear-admin": routes("/oauth**"),
  "linear-owner-label": mutations("issueAddLabel", "issueRemoveLabel", "issueLabelDelete"),
  "linear-removal": mutations("issueDelete", "issueArchive")
};
var IGNORED = String.raw`(?:[\s,\uFEFF]|#[^\n\r]*)*`;
var ADMIN = new RegExp(String.raw`\b(webhook|integration|team|user|workflowState|apiKey|oauthClient|organization|role)[A-Z]\w*${IGNORED}[({]`);
var field = (name) => new RegExp(String.raw`\b${name}${IGNORED}:`);
var keys = (value) => value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => [...Array.isArray(value) ? [] : [k], ...keys(v)]) : [];
function linearApiCategory({ method, endpoint, fields, unread, own, query }, _command, allow) {
  if (routeIn(PATTERNS["linear-admin"], method, endpoint) && held("linear-admin")) return "linear-admin";
  if (endpoint.startsWith("/oauth")) return null;
  if ((unread || fields.some((f) => /^variables\W/.test(f) && !f.startsWith("variables="))) && held("graphql-unread")) return "graphql-unread";
  const variables = fields.filter((f) => f.startsWith("variables=")).flatMap((f) => {
    try {
      return keys(JSON.parse(f.slice("variables=".length))).map((k) => `${k}:`);
    } catch {
      return [f];
    }
  });
  const text = `${unescape(query ?? own)} ${variables.join(" ")}`;
  if (!/\bmutation\b/.test(text)) return null;
  if ((mutationIn(PATTERNS["linear-owner-label"], [text]) || /\b(labelIds|addedLabelIds|removedLabelIds)\b/.test(text)) && held("linear-owner-label")) return "linear-owner-label";
  if (/\bissueLabelUpdate\b/.test(text) && (field("name").test(text) || holdsOwnerLabel(`${unescape(own)} ${text}`)) && held("linear-owner-label")) return "linear-owner-label";
  if (ADMIN.test(text) && held("linear-admin")) return "linear-admin";
  if (allow) return null;
  if ((mutationIn(PATTERNS["linear-removal"], [text]) || field("stateId").test(text) || /\bissueRelation(Create|Update)\b/.test(text) && /\bduplicate\b/.test(unescape(own))) && held("linear-removal")) return "linear-removal";
  return /\bissue(Batch)?Update\b/.test(text) && /\bdescription(Data)?\b/.test(text) && held("linear-body") ? "linear-body" : null;
}
var linearEndpoint = (host, path, query = "") => host === "api.linear.app" ? `${path}${query}` : null;
export {
  PATTERNS,
  TEXTS,
  linearApiCategory,
  linearEndpoint
};
