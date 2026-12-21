import { TERMINAL_OUTCOMES } from "./flow.mjs";
const CHAINED_OUTCOMES = TERMINAL_OUTCOMES.filter((o) => o !== "stopped");
const LABELS = { key: "labels", required: false, values: "labels" };
const BRANCHES = { key: "branches", required: false, values: "branches" };
const AUTHORS = { key: "authors", required: false, values: "logins" };
const REVIEW_STATES = ["approved", "changes-requested", "commented"];
const CONCLUSIONS = ["success", "failure", "cancelled", "timed-out", "action-required", "neutral", "skipped", "stale", "startup-failure"];
const TRIGGER_EVENTS = {
  "issue.opened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is opened, carrying one of the labels and by one of the authors where they are set.",
    filter: [LABELS, AUTHORS]
  },
  "issue.labeled": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An issue carries one of the labels: when the label is added, or already when the trigger is switched on.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.unlabeled": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "One of the labels is removed from an issue.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.assigned": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is assigned, to one of the assignees and carrying one of the labels where they are set.",
    filter: [{ key: "assignees", required: false, values: "logins" }, LABELS]
  },
  "issue.commented": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "Someone comments on an issue, one of the authors where they are set.",
    filter: [AUTHORS]
  },
  "issue.closed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is closed, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.reopened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is reopened, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.status-changed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue moves to another status of the tracker's workflow, to one of the statuses where they are set.",
    filter: [{ key: "statuses", required: false, values: "names" }, LABELS]
  },
  "issue.matched": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An open issue matches the query, in the issue provider's language (GitHub's search syntax, a GitLab filter as JSON, Gitea's search text, Azure Boards' WIQL, Jira's JQL, a Linear IssueFilter as JSON): when it comes to match, or already when the trigger is switched on.",
    filter: [{ key: "query", required: true, values: "query" }]
  },
  "pr.opened": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is opened, into one of the branches, carrying one of the labels and by one of the authors where they are set.",
    filter: [BRANCHES, LABELS, AUTHORS]
  },
  "pr.ready": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A draft pull request is marked ready for review, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "pr.review-requested": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A review is requested on a pull request, from one of the reviewers and carrying one of the labels where they are set.",
    filter: [{ key: "reviewers", required: false, values: "logins" }, LABELS]
  },
  "pr.reviewed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request gets a review, into one of the branches and in one of the states where they are set.",
    filter: [BRANCHES, { key: "states", required: false, values: "names", options: REVIEW_STATES }]
  },
  "pr.checks-failed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "A check of an open pull request's head fails, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.checks-passed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "Every check of an open pull request's head passes, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.conflicted": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "An open pull request's head conflicts with its base, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.merged": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is merged, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.closed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is closed without a merge, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "release.published": {
    category: "releases",
    capability: "repository",
    state: false,
    description: "A release is published.",
    filter: []
  },
  "workflow.completed": {
    category: "ci",
    capability: "repository",
    state: false,
    description: "A CI workflow run completes, of one of the workflows, on one of the branches and with one of the conclusions where they are set.",
    filter: [{ key: "workflows", required: false, values: "names" }, BRANCHES, { key: "conclusions", required: false, values: "names", options: CONCLUSIONS }]
  },
  "branch.pushed": {
    category: "code",
    capability: "repository",
    state: true,
    description: "One of the branches gets a new head commit.",
    filter: [{ ...BRANCHES, required: true }]
  },
  "run.ended": {
    category: "runs",
    capability: "watcher",
    state: false,
    description: "A flow run of the repository ends, of one of the templates and with one of the outcomes where they are set: the run it starts follows it, at most 3 runs after the run that started the chain. A stopped run starts none.",
    filter: [{ key: "templates", required: false, values: "names" }, { key: "outcomes", required: false, values: "names", options: CHAINED_OUTCOMES }]
  },
  merges: {
    category: "code",
    capability: "watcher",
    state: false,
    description: "Its count of merges to the default branch comes since the watcher last fired it, bots' merges left out: it fires once, and counts again from there.",
    filter: []
  },
  schedule: {
    category: "schedule",
    capability: "clock",
    state: false,
    description: "A time comes, as at names it: every few hours, every day, on weekdays, on a weekday, every 2 weeks or on a day of the month.",
    filter: []
  }
};
const TRIGGER_KINDS = Object.keys(TRIGGER_EVENTS);
const FILTER_KEYS = [...new Set(Object.values(TRIGGER_EVENTS).flatMap((e) => e.filter).map((f) => f.key))];
const after = (at, since) => Date.parse(at) > Date.parse(since);
const anyOf = (list, names) => list === void 0 || names.some((n) => n !== null && list.some((l) => l.toLowerCase() === n.toLowerCase()));
export {
  CHAINED_OUTCOMES,
  FILTER_KEYS,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  after,
  anyOf
};
