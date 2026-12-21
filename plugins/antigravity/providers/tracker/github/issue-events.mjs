import { after, anyOf } from "../../../core/trigger-events.mjs";
import { carriers, issueMatch } from "../issue-events.mjs";
const EVENTS = ".[] | select(.issue != null) | {id, event, at: .created_at, label: (.label.name // null), assignee: (.assignee.login // null), reviewer: (.requested_reviewer.login // null), number: .issue.number, title: .issue.title, url: .issue.html_url, pr: (.issue.pull_request != null), labels: [.issue.labels[]?.name]}";
const OPENED = ".[] | select(.pull_request == null) | {number, title, url: .html_url, at: .created_at, author: (.user.login // null), labels: [.labels[].name]}";
const COMMENTS = '.[] | select(.html_url | test("/issues/[0-9]+#")) | {id, at: .created_at, author: (.user.login // null), url: .html_url, number: (.issue_url | sub(".*/"; "") | tonumber)}';
const issueEvents = (read, repo) => read(`repos/${repo}/issues/events`, EVENTS, true);
const LISTED = { "issue.unlabeled": "unlabeled", "issue.assigned": "assigned", "issue.closed": "closed", "issue.reopened": "reopened" };
function listed(read, repo, type, filter, since) {
  return issueEvents(read, repo).filter((e) => e.event === type && !e.pr && after(e.at, since)).filter((e) => type === "unlabeled" ? anyOf(filter.labels, [e.label]) : anyOf(filter.labels, e.labels)).filter((e) => type !== "assigned" || anyOf(filter.assignees, [e.assignee])).map((e) => issueMatch(`event:${e.id}`, e.at, e.number, e.title, e.url));
}
const githubIssueEvents = (read, list) => (repo, event, filter, since) => {
  const type = LISTED[event];
  if (type !== void 0) return listed(read, repo, type, filter, since);
  switch (event) {
    case "issue.labeled":
      return carriers(list, repo, (filter.labels ?? []).map((label) => ({ label })));
    case "issue.matched":
      return carriers(list, repo, (filter.query ?? []).map((search) => ({ search })));
    case "issue.opened":
      return read(`repos/${repo}/issues?state=all&sort=created&direction=desc`, OPENED, true).filter((i) => after(i.at, since) && anyOf(filter.labels, i.labels) && anyOf(filter.authors, [i.author])).map((i) => issueMatch(`issue:${i.number}`, i.at, i.number, i.title, i.url));
    case "issue.commented":
      return read(`repos/${repo}/issues/comments?sort=created&direction=desc`, COMMENTS, true).filter((c) => after(c.at, since) && anyOf(filter.authors, [c.author])).map((c) => issueMatch(`comment:${c.id}`, c.at, c.number, null, c.url));
    default:
      throw new Error(`${event}: not an issue event GitHub's issue provider reports`);
  }
};
export {
  githubIssueEvents,
  issueEvents
};
