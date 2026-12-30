// The history of an issue read for who changed its title and body, on the trackers that give it by page (Jira Cloud, GitLab, Azure DevOps).
import { escaped } from '@cedarloom/shared/child';
import { firstErrorLine } from './http.mts';

// The most pages one check reads, as the poll waits for each: 2,000 changes on Jira and GitLab, 4,000 revisions on Azure DevOps.
const MAX_PAGES = 20;
// A page's entries and whether the history ends with them; null for one the tracker did not give.
export type HistoryPage<T> = { entries: T[]; last: boolean } | null;

let warn = (line: string) => { console.error(line); };
// The line of each history not read to its end goes to say from now on.
export const onHistoryCut = (say: (line: string) => void) => { warn = say; };

// Every entry of issue's history; next reads the page after the given number of entries, and first is page one where the caller read it
// itself, so that its failure throws. Null, with a line in the log, where a page is missing or fails or MAX_PAGES do not reach the end:
// the editors then count as unknown.
export function textHistory<T>(issue: string, next: (read: number) => HistoryPage<T>, first?: HistoryPage<T>): T[] | null {
  const entries: T[] = [];
  const cut = (why: string) => { warn(escaped(`${issue} text check: ${why}, so its editors count as unknown`)); return null; };
  try {
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const page = pages === 0 && first !== undefined ? first : next(entries.length);
      if (!page) return cut(`the page of its history after entry ${entries.length} is missing`);
      entries.push(...page.entries);
      if (page.last) return entries;
    }
  } catch (e) { return cut(`the page of its history after entry ${entries.length} was not read (${firstErrorLine(e)})`); }
  return cut(`its history is longer than the ${MAX_PAGES} pages read at most`);
}
