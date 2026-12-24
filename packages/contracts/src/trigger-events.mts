// The trigger event catalog (docs/decisions/0020-trigger-event-catalog.md): every event a flow trigger can fire on, each with its
// category, the capability that reports it, a one-line description and its filter fields. Trigger validation and `cedarloom triggers
// events` read it, so a new event is one entry here, plus a reader in each provider whose supportedEvents lists it.

// A filter field: key, its name in a trigger's filter; required, whether the event needs it; values, where its names come from
// (labels: the repository's labels; branches: branch names; logins: account names; names: workflow names; query: one search in the
// provider's own language, so the list holds one entry); options, the closed set of names it takes, where there is one. A list holds 1
// to 50 different names.
export type FilterKey = 'labels' | 'branches' | 'authors' | 'assignees' | 'reviewers' | 'states' | 'statuses' | 'workflows' | 'conclusions' | 'query' | 'templates' | 'outcomes';
export type FilterField = { key: FilterKey; required: boolean; values: 'labels' | 'branches' | 'logins' | 'names' | 'query'; options?: readonly string[] };
// capability: the provider capability that reports the event; clock, the watcher's own clock (schedule, which takes `at`); watcher, the
// watcher's own run journal (run.ended). state: the event matches what holds now (an issue carrying a label), also before the trigger
// was switched on; else what happens after it. shipped: the one shipped trigger the event is for (packages/config/src/triggers.mts), whose
// starts the watcher keeps to one fix; no other trigger takes it, and `cedarloom triggers events` leaves it out.
export type EventDeclaration = {
  category: 'issues' | 'pull-requests' | 'ci' | 'releases' | 'code' | 'runs' | 'schedule';
  capability: 'issues' | 'repository' | 'clock' | 'watcher';
  state: boolean;
  description: string;
  filter: readonly FilterField[];
  shipped?: 'red-main' | 'alerts' | 'pull-requests';
};

// How a flow run ends; not-ready: the issue fails the ready check.
export const TERMINAL_OUTCOMES = ['done', 'merged', 'stopped', 'failed', 'escalated', 'proposals-only', 'not-ready'] as const;
export type TerminalOutcome = (typeof TERMINAL_OUTCOMES)[number];
// The outcomes a run.ended trigger fires on: each but stopped, so a run stopped (cedarloom cancel, a stop step) ends its chain.
export const CHAINED_OUTCOMES = TERMINAL_OUTCOMES.filter((o) => o !== 'stopped');
const LABELS: FilterField = { key: 'labels', required: false, values: 'labels' };
const BRANCHES: FilterField = { key: 'branches', required: false, values: 'branches' };
const AUTHORS: FilterField = { key: 'authors', required: false, values: 'logins' };
const REVIEW_STATES = ['approved', 'changes-requested', 'commented'] as const;
const CONCLUSIONS = ['success', 'failure', 'cancelled', 'timed-out', 'action-required', 'neutral', 'skipped', 'stale', 'startup-failure'] as const;

export const TRIGGER_EVENTS = {
  'issue.opened': {
    category: 'issues', capability: 'issues', state: false,
    description: 'An issue is opened, carrying one of the labels and by one of the authors where they are set.',
    filter: [LABELS, AUTHORS],
  },
  'issue.labeled': {
    category: 'issues', capability: 'issues', state: true,
    description: 'An issue carries one of the labels: when the label is added, or already when the trigger is switched on.',
    filter: [{ ...LABELS, required: true }],
  },
  'issue.unlabeled': {
    category: 'issues', capability: 'issues', state: false,
    description: 'One of the labels is removed from an issue.',
    filter: [{ ...LABELS, required: true }],
  },
  'issue.assigned': {
    category: 'issues', capability: 'issues', state: false,
    description: 'An issue is assigned, to one of the assignees and carrying one of the labels where they are set.',
    filter: [{ key: 'assignees', required: false, values: 'logins' }, LABELS],
  },
  'issue.commented': {
    category: 'issues', capability: 'issues', state: false,
    description: 'Someone comments on an issue, one of the authors where they are set.',
    filter: [AUTHORS],
  },
  'issue.closed': {
    category: 'issues', capability: 'issues', state: false,
    description: 'An issue is closed, carrying one of the labels where they are set.',
    filter: [LABELS],
  },
  'issue.reopened': {
    category: 'issues', capability: 'issues', state: false,
    description: 'An issue is reopened, carrying one of the labels where they are set.',
    filter: [LABELS],
  },
  'issue.status-changed': {
    category: 'issues', capability: 'issues', state: false,
    description: 'An issue moves to another status of the tracker\'s workflow, to one of the statuses where they are set.',
    filter: [{ key: 'statuses', required: false, values: 'names' }, LABELS],
  },
  'issue.matched': {
    category: 'issues', capability: 'issues', state: true,
    description: 'An open issue matches the query, in the issue provider\'s language (GitHub\'s search syntax, a GitLab filter as JSON, Gitea\'s search text, Azure Boards\' WIQL, Jira\'s JQL, a Linear IssueFilter as JSON): when it comes to match, or already when the trigger is switched on.',
    filter: [{ key: 'query', required: true, values: 'query' }],
  },
  'pr.opened': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A pull request is opened, into one of the branches, carrying one of the labels and by one of the authors where they are set.',
    filter: [BRANCHES, LABELS, AUTHORS],
  },
  'pr.ready': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A draft pull request is marked ready for review, carrying one of the labels where they are set.',
    filter: [LABELS],
  },
  'pr.review-requested': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A review is requested on a pull request, from one of the reviewers and carrying one of the labels where they are set.',
    filter: [{ key: 'reviewers', required: false, values: 'logins' }, LABELS],
  },
  'pr.reviewed': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A pull request gets a review, into one of the branches and in one of the states where they are set.',
    filter: [BRANCHES, { key: 'states', required: false, values: 'names', options: REVIEW_STATES }],
  },
  'pr.checks-failed': {
    category: 'pull-requests', capability: 'repository', state: true,
    description: 'A check of an open pull request\'s head fails, into one of the branches and carrying one of the labels where they are set.',
    filter: [BRANCHES, LABELS],
  },
  'pr.checks-passed': {
    category: 'pull-requests', capability: 'repository', state: true,
    description: 'Every check of an open pull request\'s head passes, into one of the branches and carrying one of the labels where they are set.',
    filter: [BRANCHES, LABELS],
  },
  'pr.conflicted': {
    category: 'pull-requests', capability: 'repository', state: true,
    description: 'An open pull request\'s head conflicts with its base, into one of the branches and carrying one of the labels where they are set.',
    filter: [BRANCHES, LABELS],
  },
  'pr.needs-care': {
    category: 'pull-requests', capability: 'watcher', state: true, shipped: 'pull-requests',
    description: 'An open pull request the watcher takes care of needs work: a failed check, a merge conflict, commits that break a branch rule, a review text asking for changes or a review bot\'s open thread.',
    filter: [],
  },
  'pr.merged': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A pull request is merged, into one of the branches and carrying one of the labels where they are set.',
    filter: [BRANCHES, LABELS],
  },
  'pr.closed': {
    category: 'pull-requests', capability: 'repository', state: false,
    description: 'A pull request is closed without a merge, into one of the branches and carrying one of the labels where they are set.',
    filter: [BRANCHES, LABELS],
  },
  'release.published': {
    category: 'releases', capability: 'repository', state: false,
    description: 'A release is published.',
    filter: [],
  },
  'workflow.completed': {
    category: 'ci', capability: 'repository', state: false,
    description: 'A CI workflow run completes, of one of the workflows, on one of the branches and with one of the conclusions where they are set.',
    filter: [{ key: 'workflows', required: false, values: 'names' }, BRANCHES, { key: 'conclusions', required: false, values: 'names', options: CONCLUSIONS }],
  },
  'branch.pushed': {
    category: 'code', capability: 'repository', state: true,
    description: 'One of the branches gets a new head commit.',
    filter: [{ ...BRANCHES, required: true }],
  },
  'branch.red': {
    category: 'ci', capability: 'watcher', state: true, shipped: 'red-main',
    description: 'A check fails on the default branch\'s newest commit, and neither a rerun nor an open pull request repairs it.',
    filter: [],
  },
  'alert.opened': {
    category: 'code', capability: 'watcher', state: true, shipped: 'alerts',
    description: 'A security alert with a patched version is open.',
    filter: [],
  },
  'run.ended': {
    category: 'runs', capability: 'watcher', state: false,
    description: 'A flow run of the repository ends, of one of the templates and with one of the outcomes where they are set: the run it starts follows it, at most 3 runs after the run that started the chain. A stopped run starts none.',
    filter: [{ key: 'templates', required: false, values: 'names' }, { key: 'outcomes', required: false, values: 'names', options: CHAINED_OUTCOMES }],
  },
  merges: {
    category: 'code', capability: 'watcher', state: false,
    description: 'Its count of merges to the default branch comes since the watcher last fired it, bots\' merges left out: it fires once, and counts again from there.',
    filter: [],
  },
  schedule: {
    category: 'schedule', capability: 'clock', state: false,
    description: 'A time comes, as at names it: every few hours, every day, on weekdays, on a weekday, every 2 weeks or on a day of the month.',
    filter: [],
  },
} as const satisfies Record<string, EventDeclaration>;

export type TriggerKind = keyof typeof TRIGGER_EVENTS;
export const TRIGGER_KINDS = Object.keys(TRIGGER_EVENTS) as TriggerKind[];
// An event a provider reports: every kind but the clock's and the watcher's own.
export type TriggerEvent = { [K in TriggerKind]: (typeof TRIGGER_EVENTS)[K]['capability'] extends 'clock' | 'watcher' ? never : K }[TriggerKind];
// Every filter key any event declares.
export const FILTER_KEYS: FilterKey[] = [...new Set(Object.values(TRIGGER_EVENTS).flatMap((e): readonly FilterField[] => e.filter).map((f) => f.key))];

// A trigger's filter as an event reader takes it: each field the event declares, by its key.
export type EventFilter = Partial<Record<FilterKey, readonly string[]>>;
// What an event happened to: an issue, pull request, release, CI run or branch; number null for a branch; title null where the read
// gives none, as for a comment.
export type EventSubject = { kind: 'issue' | 'pull-request' | 'release' | 'run' | 'branch'; number: number | null; title: string | null; url: string };
// One event a reader found: key, the dedup key a trigger starts one run for; at, when it happened (an ISO time).
export type EventMatch = { key: string; at: string; subject: EventSubject };
// A provider's event reader: the events of repo that match filter, for a state event what holds now, else what happened after since
// (an ISO time). It throws on an event the provider does not report.
export type EventReader = (repo: string, event: TriggerEvent, filter: EventFilter, since: string) => EventMatch[];

// Whether at (an ISO time) comes after since.
export const after = (at: string, since: string) => Date.parse(at) > Date.parse(since);
// Whether a filter list, where set, holds one of names, case aside, as the providers compare label, login and status names.
export const anyOf = (list: readonly string[] | undefined, names: readonly (string | null)[]) =>
  list === undefined || names.some((n) => n !== null && list.some((l) => l.toLowerCase() === n.toLowerCase()));
