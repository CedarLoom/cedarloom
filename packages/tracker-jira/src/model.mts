// The issues of Jira's REST API as CedarLoom's: their types, state, closing pull requests and events, without any call.
import { type ClosingPullRequest, type Editor, type IssueEvent, type SolvedPullRequest, UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';

export type JiraUser = { accountId?: string; name?: string; emailAddress?: string; displayName?: string; accountType?: string } | null;
export type JiraStatus = { name?: string; statusCategory?: { key?: string } };
type JiraLink = {
  id: string;
  type: { name: string; inward?: string; outward?: string };
  inwardIssue?: { id: string; key: string; fields?: { status?: JiraStatus | null } };
  outwardIssue?: { id: string; key: string; fields?: { status?: JiraStatus | null } };
};
type JiraHistoryItem = { field: string; from?: string | null; fromString?: string | null; toString?: string | null; to?: string | null };
export type JiraHistory = { created: string; author?: JiraUser; items: JiraHistoryItem[] };
export type JiraIssue = {
  id: string;
  key: string;
  self?: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    status?: JiraStatus | null;
    resolution?: { name?: string } | null;
    resolutiondate?: string | null;
    created?: string;
    updated?: string;
    project?: { key?: string };
    fixVersions?: { name: string }[];
    creator?: JiraUser;
    reporter?: JiraUser;
    assignee?: JiraUser;
    comment?: { comments?: JiraComment[]; total?: number };
    issuelinks?: JiraLink[];
  };
  changelog?: { total?: number; histories: JiraHistory[] };
};
export type JiraComment = { id: string; author?: JiraUser; updateAuthor?: JiraUser; body?: unknown; created: string; updated?: string };
export type JiraTransition = { id: string; name: string; to: { name: string; statusCategory?: { key?: string } }; fields?: Record<string, { required?: boolean; allowedValues?: { name?: string }[] }> };
export type JiraRemoteLink = { id?: number; relationship?: string; object?: { url?: string; title?: string; summary?: string; status?: { resolved?: boolean; icon?: { title?: string } } } };

const KEY_RE = /^([A-Z][A-Z0-9_]*)-(\d+)$/i;
const PR_URL_RE = /^https?:\/\/[^/]+\/.+\/(?:pull|pulls|merge_requests|pullrequest)\/(\d+)(?:[/?#]|$)/i;

export const issueKey = (repo: string, n: number) => `${repo}-${n}`;
export const parseKey = (key: string): { repo: string; number: number } | null => {
  const m = KEY_RE.exec(key);
  return m?.[1] && m[2] ? { repo: m[1], number: Number(m[2]) } : null;
};
export const stateOf = (status?: JiraStatus | null) => (status?.statusCategory?.key === 'done' ? 'CLOSED' : 'OPEN');
// How work ends by the name of a status, a step into one or a resolution, the first that matches; CLOSED says no more than that it does.
// shortcut: English names alone, so a ticket of a workflow in another language goes to the owner; let the config name the steps once one is used.
const ENDS = [
  ['DUPLICATE', /\bduplicate/i],
  ['NOT_PLANNED', /\b(?:won['’]?t|not planned|declined?|reject(?:ed)?|cancel(?:l?ed)?|abandon(?:ed)?|obsolete|discard(?:ed)?|dismiss(?:ed)?|withdrawn|out of scope)\b/i],
  ['UNSOLVED', /\b(?:cannot|can['’]t|not|incomplete|invalid)\b/i],
  ['COMPLETED', /\b(?:done|completed?|finish(?:ed)?|fix(?:ed)?|resolved?|released?|shipped|deployed|delivered|implemented|merged|published|accepted|approved|verified|live)\b/i],
  ['CLOSED', /\bclosed?\b/i],
] as const;
const endOf = (name = '') => ENDS.find(([, names]) => names.test(name))?.[0];
export type Reason = 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE';
// The resolution each reason takes where Jira offers it, before another that means the same.
const RESOLUTION: Record<Reason, string> = { COMPLETED: 'Done', NOT_PLANNED: "Won't Do", DUPLICATE: 'Duplicate' };

// The step that closes an issue for reason, with the resolution to send where the step takes one; undefined where none fits. A step whose
// name says the reason goes first, then one that says only that the work ends. One that ends as something else, or whose name says nothing, never fits.
export function closingStep(transitions: JiraTransition[], reason: Reason): { id: string; resolution?: string } | undefined {
  const done = transitions.filter((t) => t.to.statusCategory?.key === 'done').map((t) => ({ ...t, end: endOf(`${t.name} / ${t.to.name}`) }));
  for (const end of new Set([reason, 'CLOSED', 'COMPLETED'])) {
    for (const t of done.filter((d) => d.end === end)) {
      const field = t.fields?.['resolution'];
      const names = (field?.allowedValues ?? []).flatMap((v) => v.name ?? []);
      const resolution = names.find((name) => name === RESOLUTION[reason]) ?? names.find((name) => endOf(name) === reason);
      if (resolution !== undefined) return { id: t.id, resolution };
      // Without a resolution a duplicate is told by its link, but work that is not planned only by the step itself.
      if (!field?.required && (end === reason || reason !== 'NOT_PLANNED')) return { id: t.id };
    }
  }
  return undefined;
}

// A link's outward issue is the one this issue duplicates; where the workflow offers no resolution, the link or the status gives the reason.
export const reasonOf = ({ status, resolution, issuelinks = [] }: JiraIssue['fields']): string | null => {
  if (stateOf(status) !== 'CLOSED') return null;
  const end = endOf(resolution?.name ?? status?.name);
  if (end === 'DUPLICATE' || issuelinks.some((l) => l.outwardIssue && (l.type.name.toLowerCase() === 'duplicate' || /^duplicates$/i.test(l.type.outward ?? '')))) return 'DUPLICATE';
  return end === 'NOT_PLANNED' || end === 'UNSOLVED' ? 'NOT_PLANNED' : 'COMPLETED';
};
// Cloud names an account by its id alone, as it shows an email only where the person's privacy settings let it; Data Center gives no id but a username.
export const userLogin = (user?: JiraUser): string | null => user?.accountId || user?.name || null;
export const escapeJql = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
export const jqlDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

// Extracts closing pull requests from remote links whose title or branch names the issue key.
export function closingFromLinks(key: string, links: JiraRemoteLink[]): ClosingPullRequest[] {
  const keyMatch = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const out: ClosingPullRequest[] = [];
  for (const link of links) {
    const url = link.object?.url ?? '';
    const m = PR_URL_RE.exec(url);
    if (!m?.[1]) continue;
    const title = link.object?.title ?? '';
    const summary = link.object?.summary ?? '';
    const branchMatch = /(?:branch[:\s]+)([^\s,)]+)/i.exec(summary) ?? /(?:branch[:\s]+)([^\s,)]+)/i.exec(title);
    const headRefName = branchMatch?.[1] ?? '';
    if (!keyMatch.test(title) && !keyMatch.test(summary) && !keyMatch.test(headRefName)) continue;
    const statusText = (link.object?.status?.icon?.title ?? '').toLowerCase();
    const state = statusText.includes('merged') ? 'MERGED' : statusText.includes('closed') || statusText.includes('declined') || link.object?.status?.resolved ? 'CLOSED' : 'OPEN';
    out.push({ number: Number(m[1]), state, headRefName, headRefOid: '', isCrossRepository: false });
  }
  return out;
}

export function solvedFromLinks(key: string, links: JiraRemoteLink[]): SolvedPullRequest[] {
  const keyMatch = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const out: SolvedPullRequest[] = [];
  for (const link of links) {
    const url = link.object?.url ?? '';
    const m = /^https?:\/\/[^/]+\/(.+?)(?:\/-)?\/(?:pull|pulls|merge_requests|pullrequest)\/(\d+)(?:[/?#]|$)/i.exec(url);
    if (!m?.[1]) continue;
    const title = link.object?.title ?? '';
    const summary = link.object?.summary ?? '';
    const branchMatch = /(?:branch[:\s]+)([^\s,)]+)/i.exec(summary) ?? /(?:branch[:\s]+)([^\s,)]+)/i.exec(title);
    const headRefName = branchMatch?.[1] ?? '';
    if (!keyMatch.test(title) && !keyMatch.test(summary) && !keyMatch.test(headRefName)) continue;
    const statusText = (link.object?.status?.icon?.title ?? '').toLowerCase();
    const merged = statusText.includes('merged');
    out.push({ title, merged, mergedAt: null, baseRefOid: '', mergeCommit: null, baseRepository: m[1], changedFiles: 0, files: [] });
  }
  return out;
}

// Whether an issue may have remote links: its changelog names one (RemoteIssueLink, on Cloud also RemoteWorkItemLink) or is not there in
// full, as Cloud's search gives the newest 40 entries alone.
// shortcut: a link an import set without a changelog entry is not seen, ask each issue again where a site has such links.
export const mayHaveLinks = ({ changelog }: JiraIssue): boolean =>
  changelog?.total === undefined || changelog.total > changelog.histories.length || changelog.histories.some((h) => h.items.some((item) => /^remote.*link$/i.test(item.field)));

// The accounts that changed an issue's title (Jira's summary) or description, from its changelog; unknown where the changelog came back cut short or without authors.
export function textEditors(changelog: JiraIssue['changelog']): Editor[] {
  if (!changelog || (changelog.total ?? changelog.histories.length) > changelog.histories.length) return [UNKNOWN_EDITOR];
  const edits = changelog.histories.filter((h) => h.items.some((item) => item.field === 'summary' || item.field === 'description'));
  return edits.map((h) => (h.author ? { author: userLogin(h.author), association: 'NONE' } : UNKNOWN_EDITOR));
}

// Converts Jira changelog histories into chronological IssueEvents. isDone: whether the status of an id is in the Done category, which
// the changelog does not say.
export function changelogEvents(histories: JiraHistory[], isDone: (statusId: string) => boolean): IssueEvent[] {
  const sorted = [...histories].sort((a, b) => a.created.localeCompare(b.created));
  const events: IssueEvent[] = [];
  for (const h of sorted) {
    const actor = userLogin(h.author);
    for (const item of h.items) {
      if (item.field === 'labels') {
        const before = new Set((item.fromString ?? '').split(/\s+/).filter(Boolean));
        const after = new Set((item.toString ?? '').split(/\s+/).filter(Boolean));
        for (const label of after) if (!before.has(label)) events.push({ event: 'labeled', label, actor, at: h.created });
        for (const label of before) if (!after.has(label)) events.push({ event: 'unlabeled', label, actor, at: h.created });
      } else if (item.field === 'status') {
        const fromDone = isDone(item.from ?? '');
        const toDone = isDone(item.to ?? '');
        if (item.toString) events.push({ event: 'moved', label: null, actor, at: h.created, to: item.toString });
        if (!fromDone && toDone) events.push({ event: 'closed', label: null, actor, at: h.created });
        else if (fromDone && !toDone) events.push({ event: 'reopened', label: null, actor, at: h.created });
      } else if (item.field === 'assignee' && (item.to || item.toString)) {
        // The assignee by account id, which history items give, else by display name.
        events.push({ event: 'assigned', label: null, actor, at: h.created, to: item.to || item.toString || '' });
      }
    }
  }
  return events;
}
