import { after, anyOf } from "../../../core/trigger-events.mjs";
import { issueEvents } from "./issue-events.mjs";
import { branchOf, pr, repositoryEvents } from "../repository-events.mjs";
const PULLS = ".[] | {number, title, url: .html_url, base: .base.ref, author: (.user.login // null), labels: [.labels[].name], created: .created_at, updated: .updated_at, closed: .closed_at, merged: .merged_at}";
const REVIEWS = ".[] | {id, state, at: .submitted_at, url: .html_url}";
const RELEASES = '.[] | select(.draft | not) | {id, title: (if (.name // "") == "" then .tag_name else .name end), url: .html_url, at: .published_at}';
const RUNS = '.workflow_runs[] | select(.event != "merge_group" and .event != "workflow_run") | {id, attempt: .run_attempt, workflow: .name, branch: .head_branch, conclusion: (.conclusion // null | if . == null then null else gsub("_"; "-") end), at: .updated_at, url: .html_url, number: .run_number, fork: ((.head_repository.full_name // "") != (.repository.full_name // ""))}';
const HEAD = "{sha: .commit.sha, at: .commit.commit.committer.date, url: ._links.html}";
const REVIEWED_PRS = 10;
const pulls = (read, repo, query) => read(`repos/${repo}/pulls?${query}`, PULLS, true);
function reviewed(read, repo, filter, since) {
  const states = filter.states?.map((n) => n.replaceAll("-", "_"));
  return pulls(read, repo, "state=all&sort=updated&direction=desc").filter((p) => after(p.updated, since) && branchOf(filter, p.base)).slice(0, REVIEWED_PRS).flatMap((p) => read(`repos/${repo}/pulls/${p.number}/reviews`, REVIEWS).flatMap((r) => r.at !== null && after(r.at, since) && anyOf(states, [r.state]) ? [{ key: `review:${r.id}`, at: r.at, subject: pr(p.number, p.title, r.url) }] : []));
}
function requested(read, repo, type, filter, since) {
  return issueEvents(read, repo).filter((e) => e.event === type && e.pr && after(e.at, since) && anyOf(filter.labels, e.labels)).filter((e) => type !== "review_requested" || anyOf(filter.reviewers, [e.reviewer])).map((e) => ({ key: `event:${e.id}`, at: e.at, subject: pr(e.number, e.title, e.url) }));
}
function pushed(read, repo, filter) {
  return (filter.branches ?? []).flatMap((branch) => read(`repos/${repo}/branches/${encodeURIComponent(branch)}`, HEAD).map((h) => ({ key: `push:${branch}:${h.sha}`, at: h.at, subject: { kind: "branch", number: null, title: branch, url: h.url } })));
}
const githubRepositoryEvents = (read, provider) => {
  const shared = repositoryEvents(provider, {
    // Created or ended pull requests, the newest first by the event's own time.
    pulls: (repo) => pulls(read, repo, "state=all&sort=updated&direction=desc"),
    // The open pull requests with their checks, in one GraphQL read.
    open: (repo) => provider().openPullRequestList(repo, 100).map((p) => ({
      number: p.number,
      title: p.title,
      url: p.url,
      base: p.baseRefName,
      labels: p.labels.map((l) => l.name),
      head: p.headRefOid,
      updated: p.updatedAt,
      conflicted: p.mergeable === "CONFLICTING",
      checks: p.checks
    })),
    releases: (repo) => read(`repos/${repo}/releases`, RELEASES, true),
    runs: (repo) => read(`repos/${repo}/actions/runs?status=completed`, RUNS, true)
  }, "GitHub");
  return (repo, event, filter, since) => {
    switch (event) {
      case "pr.ready":
        return requested(read, repo, "ready_for_review", filter, since);
      case "pr.review-requested":
        return requested(read, repo, "review_requested", filter, since);
      case "pr.reviewed":
        return reviewed(read, repo, filter, since);
      case "branch.pushed":
        return pushed(read, repo, filter);
      default:
        return shared(repo, event, filter, since);
    }
  };
};
export {
  githubRepositoryEvents
};
