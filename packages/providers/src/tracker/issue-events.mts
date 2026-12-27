// The issue events of the trigger event catalog (packages/contracts/src/trigger-events.mts) as an issue provider other than GitHub's reads them, through
// its own issue operations: the issues updated after the cursor (updatedSince), each one's history (events) and comments, and its issue
// list for the state events, which also GitHub's provider takes (carriers). A provider names in supportedEvents those its history gives.
// shortcut: one history or comment read per updated issue (GitLab: its label, state and system note lists), of the UPDATED newest updated;
// read them in bulk where the API offers it (Jira's bulk changelog) once a tracker updates more issues between two polls.
import { after, anyOf, type EventFilter, type EventMatch, type EventReader, type TriggerEvent } from '@cedarloom/contracts/trigger-events';
import type { IssueEvent, IssueProvider, UpdatedIssue } from '@cedarloom/contracts/tracker';

const UPDATED = 30;

export const issueMatch = (key: string, at: string, number: number, title: string | null, url: string): EventMatch =>
  ({ key, at, subject: { kind: 'issue', number, title, url } });

// The open issues of repo that list gives for any of asks (a label or a search), once each, at their last update.
export function carriers(list: IssueProvider['list'], repo: string, asks: { label?: string; search?: string }[]): EventMatch[] {
  const found = new Map<number, EventMatch>();
  for (const ask of asks) {
    for (const i of list(repo, { state: 'open', ...ask, limit: 100 })) {
      if (!found.has(i.number)) found.set(i.number, issueMatch(`issue:${i.number}`, i.updatedAt, i.number, i.title, i.url));
    }
  }
  return [...found.values()];
}

// The labels an issue carries that no event of its whole history names, as actor's additions at its creation: Jira and Linear record none
// set while an issue is created.
export const createdWith = (labels: string[], events: IssueEvent[], at: string, actor: string | null): IssueEvent[] =>
  labels.filter((label) => !events.some((e) => e.label === label)).map((label) => ({ event: 'labeled', label, actor, at }));

// The history events a catalog event is, by their IssueEvent name.
const HISTORY: Partial<Record<TriggerEvent, string>> = {
  'issue.unlabeled': 'unlabeled', 'issue.assigned': 'assigned', 'issue.closed': 'closed', 'issue.reopened': 'reopened', 'issue.status-changed': 'moved',
};

// The issues updated after since, the UPDATED newest updated of them, pull requests left out before the cut.
const updated = (issues: IssueProvider, repo: string, since: string): UpdatedIssue[] =>
  issues.updatedSince(repo, since, 100).filter((i) => !i.pullRequest).slice(0, UPDATED);

function history(issues: IssueProvider, repo: string, type: string, filter: EventFilter, since: string): EventMatch[] {
  return updated(issues, repo, since).flatMap((i) => issues.events(repo, i.number, true)
    .filter((e) => e.event === type && after(e.at, since))
    .filter((e) => (type === 'unlabeled' ? anyOf(filter.labels, [e.label]) : anyOf(filter.labels, i.labels)))
    .filter((e) => (type === 'assigned' ? anyOf(filter.assignees, [e.to ?? null]) : type !== 'moved' || anyOf(filter.statuses, [e.to ?? null])))
    .map((e) => issueMatch(`${type}:${i.number}:${e.at}:${e.to ?? e.label ?? ''}`, e.at, i.number, i.title, i.url)));
}

function commented(issues: IssueProvider, repo: string, filter: EventFilter, since: string): EventMatch[] {
  return updated(issues, repo, since).flatMap((i) => issues.comments(repo, i.number, true)
    .filter((c) => after(c.at, since) && anyOf(filter.authors, [c.author]))
    .map((c) => issueMatch(`comment:${c.url}`, c.at, i.number, i.title, c.url)));
}

// The reader of an issue provider over its operations; matched, where the provider reads issue.matched, in its own query language.
// host names the provider in the refusal of another event.
export const trackerEvents = (issues: () => IssueProvider, host: string, matched?: (repo: string, query: string) => EventMatch[]): EventReader => (repo, event, filter, since) => {
  const type = HISTORY[event];
  if (type !== undefined) return history(issues(), repo, type, filter, since);
  switch (event) {
    case 'issue.labeled':
      return carriers(issues().list, repo, (filter.labels ?? []).map((label) => ({ label })));
    case 'issue.matched':
      if (matched === undefined) break;
      return (filter.query ?? []).flatMap((query) => matched(repo, query));
    case 'issue.opened':
      return updated(issues(), repo, since)
        .filter((i) => after(i.createdAt, since) && anyOf(filter.labels, i.labels) && anyOf(filter.authors, [i.user.login]))
        .map((i) => issueMatch(`issue:${i.number}`, i.createdAt, i.number, i.title, i.url));
    case 'issue.commented':
      return commented(issues(), repo, filter, since);
  }
  throw new Error(`${event}: not an issue event the ${host} issue provider reports`);
};
