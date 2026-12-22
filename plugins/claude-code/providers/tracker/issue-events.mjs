import { after, anyOf } from "../../core/trigger-events.mjs";
const UPDATED = 30;
const issueMatch = (key, at, number, title, url) => ({ key, at, subject: { kind: "issue", number, title, url } });
function carriers(list, repo, asks) {
  const found = /* @__PURE__ */ new Map();
  for (const ask of asks) {
    for (const i of list(repo, { state: "open", ...ask, limit: 100 })) {
      if (!found.has(i.number)) found.set(i.number, issueMatch(`issue:${i.number}`, i.updatedAt, i.number, i.title, i.url));
    }
  }
  return [...found.values()];
}
const HISTORY = {
  "issue.unlabeled": "unlabeled",
  "issue.assigned": "assigned",
  "issue.closed": "closed",
  "issue.reopened": "reopened",
  "issue.status-changed": "moved"
};
const updated = (issues, repo, since) => issues.updatedSince(repo, since, 100).filter((i) => !i.pullRequest).slice(0, UPDATED);
function history(issues, repo, type, filter, since) {
  return updated(issues, repo, since).flatMap((i) => issues.events(repo, i.number, true).filter((e) => e.event === type && after(e.at, since)).filter((e) => type === "unlabeled" ? anyOf(filter.labels, [e.label]) : anyOf(filter.labels, i.labels)).filter((e) => type === "assigned" ? anyOf(filter.assignees, [e.to ?? null]) : type !== "moved" || anyOf(filter.statuses, [e.to ?? null])).map((e) => issueMatch(`${type}:${i.number}:${e.at}:${e.to ?? e.label ?? ""}`, e.at, i.number, i.title, i.url)));
}
function commented(issues, repo, filter, since) {
  return updated(issues, repo, since).flatMap((i) => issues.comments(repo, i.number, true).filter((c) => after(c.at, since) && anyOf(filter.authors, [c.author])).map((c) => issueMatch(`comment:${c.url}`, c.at, i.number, i.title, c.url)));
}
const trackerEvents = (issues, host, matched) => (repo, event, filter, since) => {
  const type = HISTORY[event];
  if (type !== void 0) return history(issues(), repo, type, filter, since);
  switch (event) {
    case "issue.labeled":
      return carriers(issues().list, repo, (filter.labels ?? []).map((label) => ({ label })));
    case "issue.matched":
      if (matched === void 0) break;
      return (filter.query ?? []).flatMap((query) => matched(repo, query));
    case "issue.opened":
      return updated(issues(), repo, since).filter((i) => after(i.createdAt, since) && anyOf(filter.labels, i.labels) && anyOf(filter.authors, [i.user.login])).map((i) => issueMatch(`issue:${i.number}`, i.createdAt, i.number, i.title, i.url));
    case "issue.commented":
      return commented(issues(), repo, filter, since);
  }
  throw new Error(`${event}: not an issue event the ${host} issue provider reports`);
};
export {
  carriers,
  issueMatch,
  trackerEvents
};
