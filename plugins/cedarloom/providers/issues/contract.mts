// The issue providers (docs/decisions/0009-providers-by-capability.md): issues, their labels and comments, their events and timelines,
// and the issues that block one. ISSUE_PROVIDERS lists every implementation for the registry (github, plus experimental linear, jira,
// gitlab, gitea, forgejo and azure). A repository is the provider's repository or tracker path (owner/repo, team key, project key, or
// org/project/repo). GitHub, GitLab, Gitea/Forgejo and Azure DevOps also support commentPullRequest; Linear and Jira throw on it. With
// cached, supported REST reads use conditional ETag requests. Each operation throws on a failed call, with "HTTP 404" in the error on
// missing labels or resources. A state is OPEN or CLOSED.
import type { AnswerInput } from '../../core/question.mts';
import type { HostedProvider, ProviderEnv, Support } from '../../core/registry.mts';
import type { EventReader, TriggerEvent } from '../../core/trigger-events.mts';
import { AZURE_ENV, FORGEJO_ENV, GH_ENV, GITEA_ENV, GL_ENV } from '../repository/contract.mts';

export const LINEAR_ENV: ProviderEnv = { token: () => 'LINEAR_API_KEY', host: 'LINEAR_HOST', config: [], repo: [] };
export const JIRA_ENV: ProviderEnv = { token: () => 'JIRA_API_TOKEN', host: 'JIRA_URL', extra: ['JIRA_EMAIL'], config: [], repo: [] };

// The trigger events each issue provider reports, which its triggerEvents reads.
const GITHUB_EVENTS: readonly TriggerEvent[] = ['issue.opened', 'issue.labeled', 'issue.unlabeled', 'issue.assigned', 'issue.commented', 'issue.closed', 'issue.reopened', 'issue.matched'];
// The trackers with a workflow give status and assignee changes; Jira and Linear take a query in their own language.
const FORGE_EVENTS: readonly TriggerEvent[] = ['issue.opened', 'issue.labeled', 'issue.unlabeled', 'issue.commented', 'issue.closed', 'issue.reopened'];
const BOARD_EVENTS: readonly TriggerEvent[] = [...FORGE_EVENTS, 'issue.assigned', 'issue.status-changed'];

// The matrix rows of an issue provider beside its operations and events (docs/providers/matrix.md), each by its description.
export const ISSUE_FEATURES = {
  selfHosted: 'A self-hosted instance, through the host variable',
  doctorLogin: "cedarloom doctor checks the issue provider's login",
  pullRequestLabels: "The watcher's labels and comments reach the repository's pull request",
} as const;
export type IssueRow = keyof IssueProvider | TriggerEvent | keyof typeof ISSUE_FEATURES;

const ANSWER = { level: 'unbuilt', note: 'cedarloom answer reads questions through the GitHub issue provider alone; the host has comments and label history', issue: 2525 } as const;
const LOGIN = { level: 'unbuilt', note: "the issue contract has no login operation; cedarloom doctor checks the repository provider's", issue: 2525 } as const;
const NO_PULLS = { level: 'none', note: 'the tracker has no pull requests' } as const;
const LABELS_GAP = (note: string, source?: string): Support => ({ level: 'unbuilt', note, ...(source ? { source } : {}), issue: 2526 });
const UNROUTED = LABELS_GAP("the tracker has no pull requests; the repository's own provider would serve them");
const NO_STATUS = { level: 'host', note: 'issues have no workflow status' } as const;
const GITEA_API = 'https://gitea.com/swagger.v1.json';
const FORGEJO_API = 'https://codeberg.org/swagger.v1.json';
const GITEA_SUPPORT = (api: string): Partial<Record<IssueRow, Support>> => ({
  'issue.assigned': { level: 'unbuilt', note: 'the issue timeline records assignee changes', source: api, issue: 2527 },
  'issue.matched': { level: 'unbuilt', note: 'the issue search takes a query (q)', source: api, issue: 2527 },
  'issue.status-changed': NO_STATUS,
  close: { level: 'emulated', note: 'a duplicate gets the duplicate label and is closed' },
  questionRead: { ...ANSWER, source: api },
  doctorLogin: LOGIN,
});

// The issue providers by name: whether each is experimental, whether the guard refuses its owner steps (guarded), the variables of its
// CLI, the trigger events it reports and the matrix rows it does not support natively.
export const ISSUE_PROVIDERS: Record<string, HostedProvider<IssueRow>> = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: GITHUB_EVENTS, support: {
    'issue.status-changed': { ...NO_STATUS, source: 'https://docs.github.com/en/rest/issues/issues' },
  } },
  linear: { experimental: true, guarded: true, env: LINEAR_ENV, supportedEvents: [...BOARD_EVENTS, 'issue.matched'], support: {
    commentPullRequest: NO_PULLS,
    questionRead: { ...ANSWER, source: 'https://linear.app/developers/graphql' },
    doctorLogin: { ...LOGIN, source: 'https://linear.app/developers/graphql' },
    pullRequestLabels: UNROUTED,
    selfHosted: { level: 'host', note: 'Linear is a cloud service; LINEAR_HOST only moves the API host' },
  } },
  jira: { experimental: true, guarded: true, env: JIRA_ENV, supportedEvents: [...BOARD_EVENTS, 'issue.matched'], support: {
    commentPullRequest: NO_PULLS,
    createLabel: { level: 'emulated', note: 'a label exists once an issue carries it' },
    labelNames: LABELS_GAP('the labels API lists every label', 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-labels/'),
    questionRead: { ...ANSWER, source: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/' },
    doctorLogin: { ...LOGIN, source: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/' },
    pullRequestLabels: UNROUTED,
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: FORGE_EVENTS, support: {
    'issue.assigned': { level: 'unbuilt', note: 'issues have assignees, and system notes record a change', source: 'https://docs.gitlab.com/api/notes/', issue: 2527 },
    'issue.matched': { level: 'unbuilt', note: 'the issue list takes search, label, assignee and milestone filters', source: 'https://docs.gitlab.com/api/issues/', issue: 2527 },
    'issue.status-changed': { level: 'unbuilt', note: 'work item statuses (Premium)', source: 'https://docs.gitlab.com/user/work_items/status/', issue: 2527 },
    questionRead: { ...ANSWER, source: 'https://docs.gitlab.com/api/notes/' },
    doctorLogin: LOGIN,
    pullRequestLabels: LABELS_GAP('addLabel writes the issue of that number; a merge request has its own iid and labels', 'https://docs.gitlab.com/api/merge_requests/'),
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_SUPPORT(GITEA_API) },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_SUPPORT(FORGEJO_API) },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: BOARD_EVENTS, support: {
    'issue.matched': { level: 'unbuilt', note: 'WIQL queries work items', source: 'https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1', issue: 2527 },
    createLabel: { level: 'emulated', note: 'a tag exists once a work item carries it' },
    labelNames: LABELS_GAP('the tags API lists every tag', 'https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/tags/list?view=azure-devops-rest-7.1'),
    questionRead: { ...ANSWER, source: 'https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/comments/get-comments?view=azure-devops-rest-7.1-preview' },
    doctorLogin: LOGIN,
    pullRequestLabels: LABELS_GAP('addLabel tags the work item of that number; a pull request has labels of its own', 'https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-labels/create?view=azure-devops-rest-7.1'),
  } },
};

// A text someone wrote: an issue's or pull request's body, or a comment. author: a login, null for a deleted account; association: the
// author's tie to the repository (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...); body: '' for none; at: when it was written, an
// ISO time; url: its page.
export type Post = { author: string | null; association: string; body: string; at: string; url: string };
// An account that changed a text after its author wrote it; UNKNOWN_EDITOR stands for an edit the provider cannot attribute, which no policy trusts.
export type Editor = { author: string | null; association: string };
export const UNKNOWN_EDITOR: Editor = { author: null, association: 'NONE' };
// A post of an issue tracker: editors are the accounts that edited its text, as far as the provider can name them (empty: unedited).
export type IssuePost = Post & { editors: Editor[] };

// An issue or pull request as updatedSince gives it.
export type UpdatedIssue = { number: number; url: string; title: string; user: { login: string | null }; labels: string[]; createdAt: string; pullRequest: boolean };

// An issue as a list gives it; closedAt null while open; assignees: the logins it is assigned to, where the provider gives them.
export type ListedIssue = { number: number; title: string; state: string; body: string; url: string; labels: { name: string }[]; assignees?: string[]; createdAt: string; updatedAt: string; closedAt: string | null };

// One issue: stateReason (COMPLETED, NOT_PLANNED, DUPLICATE, REOPENED) and milestone (its title) null for none.
export type Issue = { state: string; stateReason: string | null; title: string; body: string; labels: { name: string }[]; milestone: string | null; createdAt: string; updatedAt: string };

// An issue or pull request with its body as a post: repo is the repository that holds it now, which a transferred issue changes.
export type Item = IssuePost & { number: number; title: string; state: string; labels: { name: string }[]; repo: string; pullRequest: boolean };

// An event of an issue or pull request: event names it (labeled, unlabeled, closed, ...); label: the label of a labeled or unlabeled
// event, else null; actor: a login, null for none or a deleted account; to: where a tracker with a workflow gives them, the status a
// moved event moves to, or the assignee an assigned event names.
export type IssueEvent = { event: string; label: string | null; actor: string | null; at: string; to?: string };

// An issue that blocks another, in its repository.
export type Blocker = { repo: string; number: number; state: string };

// A pull request that closes an issue: its state is OPEN, CLOSED or MERGED; a fork's is cross-repository.
export type ClosingPullRequest = { number: number; state: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };

// An issue's or pull request's label names and its newest 50 label additions, oldest first, each with the label as it is now
// (labelUpdatedAt: the label's last change, or '9999-12-31T23:59:59.000Z' when the provider cannot verify label renames so
// cap-unlock checks fail closed), when it was added and by whom (null: a deleted account).
export type LabelHistory = { labels: string[]; added: { label: string; labelUpdatedAt: string; at: string; actor: string | null }[] };

// Every issue of a repository in a state for a backlog inventory: viewerPermission (ADMIN, MAINTAIN, WRITE, TRIAGE, READ; null
// where unknown), complete (false when a page failed or hit a rate limit), the issues read before that, and any per-page or
// per-issue failures (such as a truncated comment list).
export type IssueInventory = {
  viewerPermission: string | null;
  complete: boolean;
  issues: Record<string, unknown>[];
  failures: { at: string; error: string }[];
};

// A pull request that closes an issue, with the commits and files a bench task needs: mergeCommit (its sha) and baseRepository
// (owner/repo) null where the provider gives none; files: the first 100 files changed, each with whether it was deleted.
export type SolvedPullRequest = {
  title: string; merged: boolean; mergedAt: string | null; baseRefOid: string; mergeCommit: string | null; baseRepository: string | null;
  changedFiles: number; files: { path: string; deleted: boolean }[];
};

// An issue with the pull requests that close it, for bench tasks.
export type SolvedIssue = { title: string; body: string; closedBy: SolvedPullRequest[] };

// An issue or pull request with its question posts: the answer input (core/question.mts) without the owner's choice, and its repository.
export type QuestionRead = Omit<AnswerInput, 'letter' | 'text' | 'question'> & { repo: string };

export type IssueProvider = {
  // The issues of repo in state, newest first; label and search (GitHub's search syntax) filter them, limit caps them.
  list(repo: string, filter: { state: 'open' | 'closed' | 'all'; label?: string; search?: string; limit: number }): ListedIssue[];
  // Every issue of repo in state, paged, with its comments and closing pull requests, and the caller's permission on repo.
  inventory(repo: string, state: 'open' | 'closed' | 'all'): IssueInventory;
  // The issues of repo by number that exist (deleted, transferred or non-issue numbers left out), and repo's canonical name as the
  // provider writes it, each with the pull requests that close it and their commits and files.
  solved(repo: string, numbers: number[]): { repo: string; issues: Map<number, SolvedIssue> };
  // The issues and pull requests of repo updated after since (an ISO time), newest update first, at most limit of them: each one's
  // number, page, title, author, label names, creation time and whether it is a pull request.
  updatedSince(repo: string, since: string, limit: number): UpdatedIssue[];
  // One issue, and one issue or pull request with its body as a post.
  view(repo: string, n: number): Issue;
  // editors: whether to read who edited the body, a call of its own on GitHub; without it a GitHub item lists UNKNOWN_EDITOR, the other
  // providers always list them.
  read(repo: string, n: number, editors?: boolean): Item;
  // Its state, OPEN or CLOSED, its label names and the pull requests that close it, closed ones too; null for an issue that is deleted,
  // moved or no issue.
  closing(repo: string, n: number): { state: string; labels: string[]; closedBy: ClosingPullRequest[] } | null;
  // Its state, title, body, creation and last update (ISO times), label names and the first 50 pull requests that close it, without
  // closed ones, each with its state and whether it comes from a fork, and the logins it is assigned to where the provider gives them;
  // null for an issue that is deleted, moved or no issue.
  issue(repo: string, n: number): { state: string; title: string; body: string; createdAt: string; updatedAt: string; labels: string[]; assignees?: string[]; closedBy: { state: string; isCrossRepository: boolean }[] } | null;
  // In one read, the label history of each of items; null for an item the answer lacks, as one deleted. The read fails as a whole
  // only where it gives no answer.
  labelled(items: { repo: string; number: number }[]): (LabelHistory | null)[];
  // Its REST id, which the dependency calls take, and the body of its last comment, '' with none.
  id(repo: string, n: number): string;
  lastComment(repo: string, n: number): string;

  // Files an issue with labels and returns its link.
  create(repo: string, title: string, labels: string[], body: string): string;
  // Changes an issue's title, body, labels or milestone (null: none).
  edit(repo: string, n: number, change: { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; milestone?: string | null }): void;
  // Closes an issue with a reason or as a duplicate of another, comment posted with the close; reopens one. canCloseAsDuplicate: whether
  // the close takes duplicateOf.
  close(repo: string, n: number, how: { reason?: string; duplicateOf?: number; comment?: string }): void;
  reopen(repo: string, n: number): void;
  canCloseAsDuplicate(): boolean;

  // Adds a label to an issue or pull request; repo gets the label where it has none of that name. Removes one, and throws an HTTP 404
  // where it has none. Creates a label in repo; force updates one of that name.
  addLabel(repo: string, n: number, name: string): void;
  removeLabel(repo: string, n: number, name: string): void;
  createLabel(repo: string, label: { name: string; description: string; color?: string }, force?: boolean): void;
  // The names of repo's labels; null where the tracker keeps no list of them, as a label there exists once an item carries it.
  labelNames(repo: string): string[] | null;

  // The comments of an issue or pull request, oldest first; a comment on an issue and on a pull request, each returning its link.
  comments(repo: string, n: number, cached: boolean): IssuePost[];
  comment(repo: string, n: number, body: string): string;
  commentPullRequest(repo: string, n: number, body: string): string;
  // An issue or pull request as cedarloom answer reads it again before it posts the owner's choice (core/question.mts): repo the
  // repository that holds it now, label with its last addition and removal as needsHuman, its newest 100 comments and label events, older
  // pages too while it is open, carries label and the viewer can push. Only GitHub's provider reads one; the others refuse it.
  questionRead(repo: string, n: number, label: string): QuestionRead;
  // The trigger events of repo (core/trigger-events.mts EventReader), for each event supportedEvents names.
  triggerEvents: EventReader;
  // The events and the timeline events of an issue or pull request, oldest first.
  events(repo: string, n: number, cached: boolean): IssueEvent[];
  timeline(repo: string, n: number): IssueEvent[];

  // The issues that block an issue, and those it blocks; a blocker added or removed by its REST id (id above).
  blockers(repo: string, n: number, cached: boolean): Blocker[];
  blocking(repo: string, n: number): Blocker[];
  addBlocker(repo: string, n: number, id: string): void;
  removeBlocker(repo: string, n: number, id: string): void;
};
