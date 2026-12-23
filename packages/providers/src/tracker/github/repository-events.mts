// GitHub's reader of the repository events of the trigger event catalog (packages/contracts/src/trigger-events.mts): pull request, release, CI and push
// events. Each read is one REST call by a conditional request, which GitHub's rate limit does not count when it answers 304, but for
// pr.reviewed, one more per pull request updated since the cursor (at most REVIEWED_PRS), and branch.pushed, one per branch. The
// workflow.completed also reads the tags, once a run is newer than the cursor: every page, and from 100 tags on each counts. The
// check and conflict events read the open pull request list in one GraphQL call (packages/providers/src/tracker/repository-events.mts). Each newest-first read takes its first
// page, as the issue events do (packages/providers/src/tracker/github/issue-events.mts).
import { after, anyOf, type EventFilter, type EventMatch, type EventReader } from '@cedarloom/contracts/trigger-events';
import { issueEvents, type Read } from './issue-events.mts';
import type { RepositoryProvider } from '@cedarloom/contracts/tracker';
import { branchOf, pr, type PullItem, type ReleaseItem, repositoryEvents, type RunItem } from '../repository-events.mts';

type RawPull = PullItem & { updated: string };
const PULLS = '.[] | {number, title, url: .html_url, base: .base.ref, author: (.user.login // null), labels: [.labels[].name], created: .created_at, updated: .updated_at, closed: .closed_at, merged: .merged_at}';
const REVIEWS = '.[] | {id, state, at: .submitted_at, url: .html_url}';
const RELEASES = '.[] | select(.draft | not) | {id, title: (if (.name // "") == "" then .tag_name else .name end), url: .html_url, at: .published_at}';
// head_branch of a tag's run is the tag: a release event's always, another's where a tag of that name points at its commit.
const TAGS = '.[] | {name, sha: .commit.sha}';
// A merge queue's run (its branch gh-readonly-queue/...) and a workflow_run follow-up (on the default branch, after any run, a fork's
// too) name no branch of the code they test: neither is a workflow.completed event.
const RUNS = '.workflow_runs[] | select(.event != "merge_group" and .event != "workflow_run") | {id, event, sha: .head_sha, attempt: .run_attempt, workflow: .name, branch: .head_branch, conclusion: (.conclusion // null | if . == null then null else gsub("_"; "-") end), at: .updated_at, url: .html_url, number: .run_number, fork: ((.head_repository.full_name // "") != (.repository.full_name // ""))}';
const HEAD = '{sha: .commit.sha, at: .commit.commit.committer.date, url: ._links.html}';
// The pull requests pr.reviewed reads the reviews of, of those updated since the cursor, newest first.
// shortcut: the 10 newest updated pull requests a poll; page on once a repository gets reviews on more between two polls.
const REVIEWED_PRS = 10;

const pulls = (read: Read, repo: string, query: string) => read<RawPull>(`repos/${repo}/pulls?${query}`, PULLS, true);

function reviewed(read: Read, repo: string, filter: EventFilter, since: string): EventMatch[] {
  // A catalog name (changes-requested) as GitHub writes a review state (CHANGES_REQUESTED), case aside.
  const states = filter.states?.map((n) => n.replaceAll('-', '_'));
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

// Each branch's head commit in one conditional read, a state as the shared reader's.
function pushed(read: Read, repo: string, filter: EventFilter): EventMatch[] {
  return (filter.branches ?? []).flatMap((branch) => read<{ sha: string; at: string; url: string }>(`repos/${repo}/branches/${encodeURIComponent(branch)}`, HEAD)
    .map((h) => ({ key: `push:${branch}:${h.sha}`, at: h.at, subject: { kind: 'branch' as const, number: null, title: branch, url: h.url } })));
}

// The reader of GitHub's repository provider, over its conditional read and the provider for its open pull request list.
export const githubRepositoryEvents = (read: Read, provider: () => RepositoryProvider): EventReader => {
  const shared = repositoryEvents(provider, {
    // Created or ended pull requests, the newest first by the event's own time.
    pulls: (repo) => pulls(read, repo, 'state=all&sort=updated&direction=desc'),
    // The open pull requests with their checks, in one GraphQL read.
    open: (repo) => provider().openPullRequestList(repo, 100).map((p) => ({
      number: p.number, title: p.title, url: p.url, base: p.baseRefName, labels: p.labels.map((l) => l.name), head: p.headRefOid, updated: p.updatedAt,
      conflicted: p.mergeable === 'CONFLICTING', checks: p.checks,
    })),
    releases: (repo) => read<ReleaseItem>(`repos/${repo}/releases`, RELEASES, true),
    runs: (repo, since) => {
      const runs = read<RunItem & { event?: string; sha?: string }>(`repos/${repo}/actions/runs?status=completed`, RUNS, true);
      if (!runs.some((run) => after(run.at, since))) return runs;
      // Every tag: the list is in no order of age, so a new one can be on any page.
      const tags = new Set(read<{ name: string; sha: string }>(`repos/${repo}/tags`, TAGS).map((t) => `${t.name} ${t.sha}`));
      return runs.map(({ event, sha, ...run }) => (event === 'release' || tags.has(`${run.branch} ${sha}`) ? { ...run, branch: null } : run));
    },
  }, 'GitHub');
  return (repo, event, filter, since) => {
    switch (event) {
      case 'pr.ready': return requested(read, repo, 'ready_for_review', filter, since);
      case 'pr.review-requested': return requested(read, repo, 'review_requested', filter, since);
      case 'pr.reviewed': return reviewed(read, repo, filter, since);
      case 'branch.pushed': return pushed(read, repo, filter);
      default: return shared(repo, event, filter, since);
    }
  };
};
