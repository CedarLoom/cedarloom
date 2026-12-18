// GitHub's reader of the repository events of the trigger event catalog (core/trigger-events.mts): pull request, release, CI and push
// events. Each read is one REST call by a conditional request, which GitHub's rate limit does not count when it answers 304, but for
// pr.reviewed, one more per pull request updated since the cursor (at most REVIEWED_PRS), and branch.pushed, one per branch. The
// check and conflict events read the open pull request list. Each newest-first read takes its first page, as the issue events do
// (providers/issues/github-events.mts).
import type { EventFilter, EventMatch, EventReader, EventSubject, TriggerEvent } from '../../core/trigger-events.mts';
import { checkStates, FAILED } from '../../watcher/merge.mjs';
import { after, anyOf, issueEvents, type Read } from '../issues/github-events.mts';
import type { ListedPullRequest } from './contract.mts';

type RawPull = { number: number; title: string; url: string; base: string; author: string | null; labels: string[]; created: string; updated: string; closed: string | null; merged: string | null };
const PULLS = '.[] | {number, title, url: .html_url, base: .base.ref, author: (.user.login // null), labels: [.labels[].name], created: .created_at, updated: .updated_at, closed: .closed_at, merged: .merged_at}';
const REVIEWS = '.[] | {id, state, at: .submitted_at, url: .html_url}';
const RELEASES = '.[] | select(.draft | not) | {id, title: (if (.name // "") == "" then .tag_name else .name end), url: .html_url, at: .published_at}';
const RUNS = '.workflow_runs[] | {id, attempt: .run_attempt, workflow: .name, branch: .head_branch, conclusion, at: .updated_at, url: .html_url, number: .run_number}';
const HEAD = '{sha: .commit.sha, at: .commit.commit.committer.date, url: ._links.html}';
// The pull requests pr.reviewed reads the reviews of, of those updated since the cursor, newest first.
// shortcut: the 10 newest updated pull requests a poll; page on once a repository gets reviews on more between two polls.
const REVIEWED_PRS = 10;

// A catalog name (changes-requested, timed-out) as GitHub writes it (CHANGES_REQUESTED, timed_out), case aside.
const named = (list: readonly string[] | undefined) => list?.map((n) => n.replaceAll('-', '_'));
const pr = (number: number, title: string, url: string): EventSubject => ({ kind: 'pull-request', number, title, url });
const branchOf = (filter: EventFilter, base: string) => filter.branches === undefined || filter.branches.includes(base);

const pulls = (read: Read, repo: string, query: string) => read<RawPull>(`repos/${repo}/pulls?${query}`, PULLS, true);

function opened(read: Read, repo: string, filter: EventFilter, since: string): EventMatch[] {
  return pulls(read, repo, 'state=all&sort=created&direction=desc')
    .filter((p) => after(p.created, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) && anyOf(filter.authors, [p.author]))
    .map((p) => ({ key: `pr:${p.number}`, at: p.created, subject: pr(p.number, p.title, p.url) }));
}

// A merged pull request for pr.merged, one closed without a merge for pr.closed.
function ended(read: Read, repo: string, merged: boolean, filter: EventFilter, since: string): EventMatch[] {
  return pulls(read, repo, 'state=closed&sort=updated&direction=desc').flatMap((p) => {
    const at = merged ? p.merged : p.merged === null ? p.closed : null;
    return at !== null && after(at, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels)
      ? [{ key: `pr:${p.number}`, at, subject: pr(p.number, p.title, p.url) }] : [];
  });
}

function reviewed(read: Read, repo: string, filter: EventFilter, since: string): EventMatch[] {
  const states = named(filter.states);
  return pulls(read, repo, 'state=all&sort=updated&direction=desc')
    .filter((p) => after(p.updated, since) && branchOf(filter, p.base))
    .slice(0, REVIEWED_PRS)
    .flatMap((p) => read<{ id: number; state: string; at: string | null; url: string }>(`repos/${repo}/pulls/${p.number}/reviews`, REVIEWS)
      .flatMap((r) => (r.at !== null && after(r.at, since) && anyOf(states, [r.state]) ? [{ key: `review:${r.id}`, at: r.at, subject: pr(p.number, p.title, r.url) }] : [])));
}

// A pull request event of the issue event list: ready_for_review or review_requested.
function requested(read: Read, repo: string, type: string, filter: EventFilter, since: string): EventMatch[] {
  return issueEvents(read, repo)
    .filter((e) => e.event === type && e.pr && after(e.at, since) && anyOf(filter.labels, e.labels))
    .filter((e) => type !== 'review_requested' || anyOf(filter.reviewers, [e.reviewer]))
    .map((e) => ({ key: `event:${e.id}`, at: e.at, subject: pr(e.number, e.title, e.url) }));
}

// The open pull requests whose head is in a state: each once per head, so a new head that fails again starts again.
const HEAD_STATES: Partial<Record<TriggerEvent, (p: ListedPullRequest) => boolean>> = {
  'pr.checks-failed': (p) => checkStates(p.checks).some((c) => c.state === 'red' && FAILED.includes(c.conclusion)),
  'pr.checks-passed': (p) => p.checks.length > 0 && checkStates(p.checks).every((c) => c.state === 'green'),
  'pr.conflicted': (p) => p.mergeable === 'CONFLICTING',
};

function headState(list: ListedPullRequest[], holds: (p: ListedPullRequest) => boolean, filter: EventFilter): EventMatch[] {
  return list
    .filter((p) => holds(p) && branchOf(filter, p.baseRefName) && anyOf(filter.labels, p.labels.map((l) => l.name)))
    .map((p) => ({ key: `pr:${p.number}:${p.headRefOid}`, at: p.updatedAt, subject: pr(p.number, p.title, p.url) }));
}

function released(read: Read, repo: string, since: string): EventMatch[] {
  return read<{ id: number; title: string; url: string; at: string | null }>(`repos/${repo}/releases`, RELEASES, true)
    .flatMap((r) => (r.at !== null && after(r.at, since) ? [{ key: `release:${r.id}`, at: r.at, subject: { kind: 'release' as const, number: null, title: r.title, url: r.url } }] : []));
}

function completed(read: Read, repo: string, filter: EventFilter, since: string): EventMatch[] {
  const conclusions = named(filter.conclusions);
  return read<{ id: number; attempt: number; workflow: string; branch: string | null; conclusion: string | null; at: string; url: string; number: number }>(`repos/${repo}/actions/runs?status=completed`, RUNS, true)
    .filter((r) => after(r.at, since) && anyOf(filter.workflows, [r.workflow]) && (filter.branches === undefined || (r.branch !== null && filter.branches.includes(r.branch))) && anyOf(conclusions, [r.conclusion]))
    .map((r) => ({ key: `run:${r.id}:${r.attempt}`, at: r.at, subject: { kind: 'run' as const, number: r.number, title: r.workflow, url: r.url } }));
}

// Each branch's head commit, a state: a push can carry a commit made before since, so the key, not the time, marks a new head.
function pushed(read: Read, repo: string, filter: EventFilter): EventMatch[] {
  return (filter.branches ?? []).flatMap((branch) => read<{ sha: string; at: string; url: string }>(`repos/${repo}/branches/${encodeURIComponent(branch)}`, HEAD)
    .map((h) => ({ key: `push:${branch}:${h.sha}`, at: h.at, subject: { kind: 'branch' as const, number: null, title: branch, url: h.url } })));
}

// The reader of GitHub's repository provider, over its conditional read and its open pull request list.
export const githubRepositoryEvents = (read: Read, openList: (repo: string, limit: number) => ListedPullRequest[]): EventReader => (repo, event, filter, since) => {
  const holds = HEAD_STATES[event];
  if (holds !== undefined) return headState(openList(repo, 100), holds, filter);
  switch (event) {
    case 'pr.opened': return opened(read, repo, filter, since);
    case 'pr.ready': return requested(read, repo, 'ready_for_review', filter, since);
    case 'pr.review-requested': return requested(read, repo, 'review_requested', filter, since);
    case 'pr.reviewed': return reviewed(read, repo, filter, since);
    case 'pr.merged': return ended(read, repo, true, filter, since);
    case 'pr.closed': return ended(read, repo, false, filter, since);
    case 'release.published': return released(read, repo, since);
    case 'workflow.completed': return completed(read, repo, filter, since);
    case 'branch.pushed': return pushed(read, repo, filter);
    default: throw new Error(`${event}: not a repository event GitHub reports`);
  }
};
