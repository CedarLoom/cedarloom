import { after, anyOf } from "../../core/trigger-events.mjs";
import { checkStates, FAILED } from "../../core/merge.mjs";
const PER_POLL = 10;
const pr = (number, title, url) => ({ kind: "pull-request", number, title, url });
const branchOf = (filter, base) => filter.branches === void 0 || filter.branches.includes(base);
function opened(pulls, filter, since) {
  return pulls.filter((p) => after(p.created, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) && anyOf(filter.authors, [p.author])).map((p) => ({ key: `pr:${p.number}`, at: p.created, subject: pr(p.number, p.title, p.url) }));
}
function ended(pulls, merged, filter, since) {
  return pulls.flatMap((p) => {
    const at = merged ? p.merged : p.merged === null ? p.closed : null;
    return at !== null && after(at, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) ? [{ key: `pr:${p.number}`, at, subject: pr(p.number, p.title, p.url) }] : [];
  });
}
const HEAD_STATES = {
  "pr.checks-failed": (p) => p.checks !== null && checkStates(p.checks).some((c) => c.state === "red" && FAILED.includes(c.conclusion)),
  "pr.checks-passed": (p) => p.checks !== null && p.checks.length > 0 && checkStates(p.checks).every((c) => c.state === "green"),
  "pr.conflicted": (p) => p.conflicted
};
function headState(list, holds, filter) {
  return list.filter((p) => holds(p) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels)).map((p) => ({ key: `pr:${p.number}:${p.head}`, at: p.updated, subject: pr(p.number, p.title, p.url) }));
}
function pullEvents(items, filter, since) {
  return items.filter((e) => after(e.at, since) && branchOf(filter, e.base) && anyOf(filter.labels, e.labels) && anyOf(filter.reviewers, [e.reviewer]) && anyOf(filter.states, [e.state])).map((e) => ({ key: e.key, at: e.at, subject: pr(e.number, e.title, e.url) }));
}
function released(releases, since) {
  return releases.flatMap((r) => r.at !== null && after(r.at, since) ? [{ key: `release:${r.id}`, at: r.at, subject: { kind: "release", number: null, title: r.title, url: r.url } }] : []);
}
function completed(runs, filter, since) {
  return runs.filter((r) => !r.fork && !r.branch?.startsWith("cedarloom/") && after(r.at, since) && anyOf(filter.workflows, [r.workflow]) && (filter.branches === void 0 || r.branch !== null && filter.branches.includes(r.branch)) && anyOf(filter.conclusions, [r.conclusion])).map((r) => ({ key: `run:${r.id}:${r.attempt}`, at: r.at, subject: { kind: "run", number: r.number, title: r.workflow, url: r.url } }));
}
function pushed(provider, repo, filter) {
  return (filter.branches ?? []).flatMap((branch) => {
    const sha = provider.branchHead(repo, branch);
    return sha === null ? [] : [{ key: `push:${branch}:${sha}`, at: provider.commitDate(repo, sha), subject: { kind: "branch", number: null, title: branch, url: provider.webUrl(repo, { kind: "commit", sha }) } }];
  });
}
const need = (list, event, host) => {
  if (list === void 0) throw new Error(`${event}: not a repository event the ${host} provider reports`);
  return list;
};
const repositoryEvents = (provider, lists, host) => (repo, event, filter, since) => {
  const holds = HEAD_STATES[event];
  if (holds !== void 0) return headState(need(lists.open, event, host)(repo, since, event !== "pr.conflicted"), holds, filter);
  switch (event) {
    case "pr.opened":
      return opened(need(lists.pulls, event, host)(repo, since), filter, since);
    case "pr.merged":
      return ended(need(lists.pulls, event, host)(repo, since), true, filter, since);
    case "pr.closed":
      return ended(need(lists.pulls, event, host)(repo, since), false, filter, since);
    case "pr.ready":
    case "pr.review-requested":
    case "pr.reviewed":
      return pullEvents(need(lists.pullEvents, event, host)(repo, since, event), filter, since);
    case "release.published":
      return released(need(lists.releases, event, host)(repo, since), since);
    case "workflow.completed":
      return completed(need(lists.runs, event, host)(repo, since), filter, since);
    case "branch.pushed":
      return pushed(provider(), repo, filter);
    default:
      throw new Error(`${event}: not a repository event the ${host} provider reports`);
  }
};
export {
  PER_POLL,
  branchOf,
  pr,
  repositoryEvents
};
