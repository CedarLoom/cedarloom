// GitHub's reader of the issue events of the trigger event catalog (core/trigger-events.mts). Each read is one REST call by a
// conditional request, which GitHub's rate limit does not count when it answers 304, or for a state event one issue list per label or
// query. Each newest-first read takes its first page: more than 100 events of a kind between two reads leaves the oldest out.
// shortcut: the newest 100 events of a read; page back to the cursor once a repository has that many between two polls.
import type { EventFilter, EventMatch, EventReader, TriggerEvent } from '../../core/trigger-events.mts';
import type { IssueProvider } from './contract.mts';
import { carriers, issueMatch } from './labelled-events.mts';

// A GET of path through the jq filter, by GitHub's conditional request (providers/repository/github.mts conditional); newest: a
// newest-first list, read on its first page alone.
export type Read = <T>(path: string, jq: string, newest?: boolean) => T[];

// An issue event of the repository's event list: an issue's or a pull request's, with the label, assignee or reviewer it names.
export type RawIssueEvent = {
  id: number; event: string; at: string; label: string | null; assignee: string | null; reviewer: string | null;
  number: number; title: string; url: string; pr: boolean; labels: string[];
};
const EVENTS = '.[] | select(.issue != null) | {id, event, at: .created_at, label: (.label.name // null), assignee: (.assignee.login // null), reviewer: (.requested_reviewer.login // null), number: .issue.number, title: .issue.title, url: .issue.html_url, pr: (.issue.pull_request != null), labels: [.issue.labels[]?.name]}';
const OPENED = '.[] | select(.pull_request == null) | {number, title, url: .html_url, at: .created_at, author: (.user.login // null), labels: [.labels[].name]}';
const COMMENTS = '.[] | select(.html_url | test("/issues/[0-9]+#")) | {id, at: .created_at, author: (.user.login // null), url: .html_url, number: (.issue_url | sub(".*/"; "") | tonumber)}';

// Whether at (an ISO time) comes after since.
export const after = (at: string, since: string) => Date.parse(at) > Date.parse(since);
// Whether a filter list, where set, holds one of names, as GitHub compares label names and logins: case aside.
export const anyOf = (list: readonly string[] | undefined, names: readonly (string | null)[]) =>
  list === undefined || names.some((n) => n !== null && list.some((l) => l.toLowerCase() === n.toLowerCase()));

// The repository's issue and pull request events, newest first.
export const issueEvents = (read: Read, repo: string) => read<RawIssueEvent>(`repos/${repo}/issues/events`, EVENTS, true);

// The issue events read from the event list, by their GitHub event name.
const LISTED: Partial<Record<TriggerEvent, string>> = { 'issue.unlabeled': 'unlabeled', 'issue.assigned': 'assigned', 'issue.closed': 'closed', 'issue.reopened': 'reopened' };

function listed(read: Read, repo: string, type: string, filter: EventFilter, since: string): EventMatch[] {
  return issueEvents(read, repo)
    .filter((e) => e.event === type && !e.pr && after(e.at, since))
    .filter((e) => (type === 'unlabeled' ? anyOf(filter.labels, [e.label]) : anyOf(filter.labels, e.labels)))
    .filter((e) => type !== 'assigned' || anyOf(filter.assignees, [e.assignee]))
    .map((e) => issueMatch(`event:${e.id}`, e.at, e.number, e.title, e.url));
}

// The reader of a GitHub issue provider, over its conditional read and its own issue list.
export const githubIssueEvents = (read: Read, list: IssueProvider['list']): EventReader => (repo, event, filter, since) => {
  const type = LISTED[event];
  if (type !== undefined) return listed(read, repo, type, filter, since);
  switch (event) {
    case 'issue.labeled':
      return carriers(list, repo, (filter.labels ?? []).map((label) => ({ label })));
    case 'issue.matched':
      return carriers(list, repo, (filter.query ?? []).map((search) => ({ search })));
    case 'issue.opened':
      return read<{ number: number; title: string; url: string; at: string; author: string | null; labels: string[] }>(`repos/${repo}/issues?state=all&sort=created&direction=desc`, OPENED, true)
        .filter((i) => after(i.at, since) && anyOf(filter.labels, i.labels) && anyOf(filter.authors, [i.author]))
        .map((i) => issueMatch(`issue:${i.number}`, i.at, i.number, i.title, i.url));
    case 'issue.commented':
      return read<{ id: number; at: string; author: string | null; url: string; number: number }>(`repos/${repo}/issues/comments?sort=created&direction=desc`, COMMENTS, true)
        .filter((c) => after(c.at, since) && anyOf(filter.authors, [c.author]))
        .map((c) => issueMatch(`comment:${c.id}`, c.at, c.number, null, c.url));
    default:
      throw new Error(`${event}: not an issue event GitHub's issue provider reports`);
  }
};
