// The issue events every issue provider reads through its issue list: a state event, whose matches are the open issues that carry a
// label or match a query, each once.
import type { EventMatch, EventReader } from '../../core/trigger-events.mts';
import type { IssueProvider } from './contract.mts';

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

// The reader of a provider that reports issue.labeled alone, over its issue list; host names the provider in the refusal of any other event.
export const labelledOnly = (list: IssueProvider['list'], host: string): EventReader => (repo, event, filter) => {
  if (event !== 'issue.labeled') throw new Error(`${event}: not an event the ${host} issue provider reports`);
  return carriers(list, repo, (filter.labels ?? []).map((label) => ({ label })));
};
