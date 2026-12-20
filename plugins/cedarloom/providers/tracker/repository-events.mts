// The repository events of the trigger event catalog (core/trigger-events.mts) as every repository provider reads them: from its
// pull requests, open pull requests, releases and CI runs, each a list newest first that the provider reads in one call of its own
// API, and from each branch's head. A provider names in supportedEvents only the events whose list it gives.
import { after, anyOf, type EventFilter, type EventMatch, type EventReader, type EventSubject, type TriggerEvent } from '../../core/trigger-events.mts';
import { checkStates, FAILED } from '../../core/merge.mts';
import type { Check, RepositoryProvider } from './repository-contract.mts';

// A pull request: base its target branch; closed and merged ISO times, null until then (a merged one has both).
export type PullItem = { number: number; title: string; url: string; base: string; author: string | null; labels: string[]; created: string; closed: string | null; merged: string | null };
// An open pull request at its head: conflicted, whether it conflicts with its base; checks, its checks, null where the list gives none.
export type OpenItem = { number: number; title: string; url: string; base: string; labels: string[]; head: string; updated: string; conflicted: boolean; checks: Check[] | null };
// A published release; at null for one not published.
export type ReleaseItem = { id: string | number; title: string; url: string; at: string | null };
// A completed CI run: conclusion in the catalog's words (core/trigger-events.mts CONCLUSIONS), null for none; at its last update; fork,
// whether it ran a fork's code (a fork's pull request).
export type RunItem = { id: string | number; attempt: number; workflow: string; branch: string | null; conclusion: string | null; at: string; url: string; number: number; fork: boolean };
// The lists a provider reads, those it has: each newest first, of what changed after since where the provider's API narrows by time.
type List<T> = (repo: string, since: string) => T[];
export type RepositoryLists = { pulls?: List<PullItem>; open?: (repo: string) => OpenItem[]; releases?: List<ReleaseItem>; runs?: List<RunItem> };

export const pr = (number: number, title: string, url: string): EventSubject => ({ kind: 'pull-request', number, title, url });
export const branchOf = (filter: EventFilter, base: string) => filter.branches === undefined || filter.branches.includes(base);

function opened(pulls: PullItem[], filter: EventFilter, since: string): EventMatch[] {
  return pulls
    .filter((p) => after(p.created, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) && anyOf(filter.authors, [p.author]))
    .map((p) => ({ key: `pr:${p.number}`, at: p.created, subject: pr(p.number, p.title, p.url) }));
}

// A merged pull request for pr.merged, one closed without a merge for pr.closed.
function ended(pulls: PullItem[], merged: boolean, filter: EventFilter, since: string): EventMatch[] {
  return pulls.flatMap((p) => {
    const at = merged ? p.merged : p.merged === null ? p.closed : null;
    return at !== null && after(at, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels)
      ? [{ key: `pr:${p.number}`, at, subject: pr(p.number, p.title, p.url) }] : [];
  });
}

// The open pull requests whose head is in a state: each once per head, so a new head that fails again starts again.
const HEAD_STATES: Partial<Record<TriggerEvent, (p: OpenItem) => boolean>> = {
  'pr.checks-failed': (p) => p.checks !== null && checkStates(p.checks).some((c) => c.state === 'red' && FAILED.includes(c.conclusion)),
  'pr.checks-passed': (p) => p.checks !== null && p.checks.length > 0 && checkStates(p.checks).every((c) => c.state === 'green'),
  'pr.conflicted': (p) => p.conflicted,
};

function headState(list: OpenItem[], holds: (p: OpenItem) => boolean, filter: EventFilter): EventMatch[] {
  return list
    .filter((p) => holds(p) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels))
    .map((p) => ({ key: `pr:${p.number}:${p.head}`, at: p.updated, subject: pr(p.number, p.title, p.url) }));
}

function released(releases: ReleaseItem[], since: string): EventMatch[] {
  return releases.flatMap((r) => (r.at !== null && after(r.at, since) ? [{ key: `release:${r.id}`, at: r.at, subject: { kind: 'release' as const, number: null, title: r.title, url: r.url } }] : []));
}

// A CI run of a fork's code, whose branch name its author picks, and one on a branch a trigger's run of no issue pushes (cedarloom/),
// which would start that trigger again, are none.
function completed(runs: RunItem[], filter: EventFilter, since: string): EventMatch[] {
  return runs
    .filter((r) => !r.fork && !r.branch?.startsWith('cedarloom/') && after(r.at, since) && anyOf(filter.workflows, [r.workflow]) && (filter.branches === undefined || (r.branch !== null && filter.branches.includes(r.branch))) && anyOf(filter.conclusions, [r.conclusion]))
    .map((r) => ({ key: `run:${r.id}:${r.attempt}`, at: r.at, subject: { kind: 'run' as const, number: r.number, title: r.workflow, url: r.url } }));
}

// Each branch's head commit, a state: a push can carry a commit made before since, so the key, not the time, marks a new head.
function pushed(provider: RepositoryProvider, repo: string, filter: EventFilter): EventMatch[] {
  return (filter.branches ?? []).flatMap((branch) => {
    const sha = provider.branchHead(repo, branch);
    return sha === null ? [] : [{ key: `push:${branch}:${sha}`, at: provider.commitDate(repo, sha), subject: { kind: 'branch' as const, number: null, title: branch, url: provider.webUrl(repo, { kind: 'commit', sha }) } }];
  });
}

const need = <T,>(list: ((repo: string, since: string) => T[]) | undefined, event: TriggerEvent, host: string) => {
  if (list === undefined) throw new Error(`${event}: not a repository event the ${host} provider reports`);
  return list;
};

// The reader of a repository provider over its lists and its branch heads; host names it in the refusal of an event whose list it lacks.
export const repositoryEvents = (provider: () => RepositoryProvider, lists: RepositoryLists, host: string): EventReader => (repo, event, filter, since) => {
  const holds = HEAD_STATES[event];
  if (holds !== undefined) return headState(need(lists.open, event, host)(repo, since), holds, filter);
  switch (event) {
    case 'pr.opened': return opened(need(lists.pulls, event, host)(repo, since), filter, since);
    case 'pr.merged': return ended(need(lists.pulls, event, host)(repo, since), true, filter, since);
    case 'pr.closed': return ended(need(lists.pulls, event, host)(repo, since), false, filter, since);
    case 'release.published': return released(need(lists.releases, event, host)(repo, since), since);
    case 'workflow.completed': return completed(need(lists.runs, event, host)(repo, since), filter, since);
    case 'branch.pushed': return pushed(provider(), repo, filter);
    default: throw new Error(`${event}: not a repository event the ${host} provider reports`);
  }
};
