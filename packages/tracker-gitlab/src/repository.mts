// The GitLab repository provider (packages/contracts/src/tracker.mts), over GitLab's REST API v4, and GraphQL for its security findings
// (api.mts). A repository is a project's path below its groups, as group/project or group/team/project (GITLAB_NAME). Its tests
// run against the responses GitLab's API docs record (test/fixtures/gitlab/, https://docs.gitlab.com/api/rest/), and by hand on a real server.
// shortcut: REST reads one merge request, pipeline or commit at a time; move the polled reads to GraphQL once a watcher's polls run into GitLab's limits.
import { gitlabBase, gitlabOrigin, GITLAB_NAME } from '@cedarloom/contracts/origins';
import { validLogin } from '@cedarloom/shared/precheck';
import { AGENT_LINE } from '@cedarloom/shared/thread';
import { SEVERITIES } from '@cedarloom/shared/order';
import type { AlertKind } from '@cedarloom/contracts/alerts';
import type { Check, CheckState, CiRun, ComparedFile, OpenPullRequest, Page, PullRequestRef, RepositoryLinks, RepositoryProvider, Ruleset, Run, RunStep, StoppedJob } from '@cedarloom/contracts/tracker';
import { asOneComment, type Editor, firstHttps, mayBeNamed, noRules, statusDetail, UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import { REPOSITORY_GONE, visibilityOf } from '@cedarloom/contracts/names';
import { gitlabHttp } from './api.mts';
import { gitlabRuleChanges } from './rule-changes.mts';
import { PER_POLL, type PullEventItem, type PullEventKind, repositoryEvents } from '@cedarloom/providers/tracker/repository-events';
import { type EtagCache, fileForm, httpError, httpRunner, uploadImages } from '@cedarloom/providers/tracker/http';
import { originFromCwd } from '@cedarloom/providers/tracker/origin';

// GitLab's REST API names no editor of a note, and GraphQL the last one only, so one changed since it was created counts as edited by an
// unknown account.
export const noteEditors = (note: { created_at: string; updated_at?: string }): Editor[] => (note.updated_at === note.created_at ? [] : [UNKNOWN_EDITOR]);
type User = { id: number; username: string; bot?: boolean };
type Member = { username: string; state: string; access_level: number };
type Project = { path_with_namespace: string; default_branch: string | null; visibility?: string; archived: boolean; forked_from_project?: unknown; namespace: { id: number; kind: string; full_path: string }; permissions?: { project_access: { access_level: number } | null; group_access: { access_level: number } | null }; only_allow_merge_if_pipeline_succeeds?: boolean; only_allow_merge_if_all_discussions_are_resolved?: boolean; merge_trains_enabled?: boolean; merge_method?: string; approvals_before_merge?: number | null };
// The statuses of a merge train car that still waits or merges (https://docs.gitlab.com/api/merge_trains/).
const CAR_ACTIVE = ['idle', 'fresh', 'stale', 'merging'];
// A project's push rule (Premium, https://docs.gitlab.com/api/project_push_rules/), the parts branchRules reads.
type PushRule = { reject_unsigned_commits?: boolean; commit_message_regex?: string | null; commit_message_negative_regex?: string | null; branch_name_regex?: string | null };
type MergeRequest = {
  iid: number; state: string; title: string; description: string | null; web_url: string; author: User | null; source_branch: string; target_branch: string; source_project_id: number | null; target_project_id: number;
  labels: string[]; draft: boolean; sha: string | null; has_conflicts: boolean; detailed_merge_status: string; auto_merge?: boolean; merge_when_pipeline_succeeds?: boolean; created_at: string; updated_at: string; closed_at: string | null; merged_at: string | null;
  merge_commit_sha: string | null; squash_commit_sha: string | null; changes_count?: string | null; force_remove_source_branch?: boolean | null;
};
type Commit = { id: string; message: string; committed_date: string | null; author_email: string | null; parent_ids: string[]; status?: string | null };
type Pipeline = { id: number; status: string; source: string; ref: string; sha: string; name?: string | null; web_url: string; created_at: string; updated_at: string };
type Job = { id: number; name: string; status: string; allow_failure: boolean; failure_reason?: string; started_at: string | null; finished_at: string | null; web_url: string };
type Status = { id: number; name: string; status: string; allow_failure: boolean; started_at: string | null; finished_at: string | null; target_url: string | null; description?: string | null };
type Diff = { old_path: string; new_path: string; diff: string; new_file: boolean; renamed_file: boolean; deleted_file: boolean; collapsed?: boolean | null; too_large?: boolean | null };
type Note = { id: number; type: string | null; body: string; author: User | null; created_at: string; updated_at?: string; system: boolean; resolvable: boolean; resolved?: boolean; position?: { head_sha: string; new_path: string | null; old_path: string | null; new_line: number | null; old_line: number | null } | null };
type Discussion = { id: string; notes: Note[] };
type Reviewer = { user: User; state: string; created_at: string };
type Finding = { id: string; severity: string | null; scanner: { name: string | null } | null; resolvedOnDefaultBranch: boolean; location: { file?: string | null; dependency?: { package?: { name?: string | null } | null } | null } | null };
type Findings = { project?: { vulnerabilities?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Finding[] } | null } | null };

const MR_NUMBER = /^[1-9]\d*$/;
const CODEOWNERS_FILES = ['CODEOWNERS', 'docs/CODEOWNERS', '.gitlab/CODEOWNERS'];
// The entries of a CODEOWNERS file that need approval: a path pattern as fnmatch patterns and the @owners of its line, else of its section's
// header; an optional section (^[Name]) needs none. The last line that matches a file owns it in GitLab and a line that leaves paths out (!)
// is not read: here every matching line counts, so a reviewer may be asked for a file a later line gives to others.
const codeOwnerEntries = (text: string): { patterns: string[]; owners: string[] }[] => {
  let section = { optional: false, owners: [] as string[] };
  return text.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, '').trim()).filter(Boolean).flatMap((line) => {
    const header = /^(\^?)\[[^\]]+\](?:\[\d+\])?(.*)$/.exec(line);
    if (header) { section = { optional: header[1] === '^', owners: ownersIn(header[2]!) }; return []; }
    if (section.optional || line.startsWith('!')) return [];
    const [pattern = '', ...rest] = line.split(/\s+/);
    const own = ownersIn(rest.join(' '));
    // A leading slash anchors the path at the root, else it matches at any depth; a name also owns what it holds.
    const p = `${pattern.startsWith('/') ? '' : '**/'}${pattern.replace(/^\//, '')}`;
    return [{ patterns: p.endsWith('/') ? [`${p}**`] : [p, `${p}/**`], owners: own.length ? own : section.owners }];
  });
};
const ownersIn = (text: string) => [...text.matchAll(/(?:^|\s)@([\w./-]+)/g)].map((m) => m[1]!);
// A system note's event of a merge request: "marked this merge request as **ready**", "requested review from @a and @b" (which may go on
// "and removed review request for @c"), "approved this merge request" and "requested changes".
const noteEvents = (mr: MergeRequest, n: Note, event: PullEventKind): PullEventItem[] => {
  const item = { number: mr.iid, title: mr.title, url: `${mr.web_url}#note_${n.id}`, base: mr.target_branch, labels: mr.labels, at: n.created_at };
  switch (event) {
    case 'pr.ready': return n.body.startsWith('marked this merge request as **ready**') ? [{ ...item, key: `ready:${n.id}`, reviewer: null, state: null }] : [];
    case 'pr.review-requested': return /^requested review from /.test(n.body) ? [...n.body.split(' and removed ')[0]!.matchAll(/@([\w.-]+)/g)].map((m) => ({ ...item, key: `review-requested:${n.id}:${m[1]}`, reviewer: m[1]!, state: null })) : [];
    default: {
      const state = n.body === 'approved this merge request' ? 'approved' : n.body === 'requested changes' ? 'changes-requested' : null;
      return state ? [{ ...item, key: `review:${n.id}`, reviewer: null, state }] : [];
    }
  }
};
const DISCUSSION_ID = /^projects\/[A-Za-z0-9_.~%-]+\/merge_requests\/[1-9]\d*\/discussions\/[A-Za-z0-9]+$/;

const base = () => gitlabBase().base;

// A text GitLab runs no quick action from: it runs a line that starts with a command (/merge, /approve, /label) from a description or
// note with the rights of whoever posts it, so a worker's text must not carry one through the watcher's token. The backslash does not
// show in the rendered text.
export const inert = (text: string) => text.replace(/^([^\S\r\n]*)\/(?=[a-z])/gim, '$1\\/');

// A page's path below its repository.
const path = (page: Page) => {
  switch (page.kind) {
    case 'issue': return `issues/${page.number}`;
    case 'pullRequest': return `merge_requests/${page.number}`;
    case 'run': return `pipelines/${page.number}`;
    case 'commit': return `commit/${page.sha}`;
    case 'checks': return `commit/${page.sha}/pipelines`;
    case 'alert': return `security/vulnerabilities/${page.number}`;
    case 'rules': return 'settings/repository';
    case 'settings': return 'settings/merge_requests';
  }
};

// GitLab's links below its base URL.
export const gitlabLinks: RepositoryLinks = {
  webUrl: (repo, page) => `${base()}/${repo}/-/${path(page)}`,
  cloneUrl: (repo) => `${base()}/${repo}.git`,
  origin: () => gitlabBase().url.origin,
  // GitLab closes an issue of another project by its full path too.
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  parseRepository: gitlabOrigin,
  parseWebUrl: (url) => {
    let parsed: URL;
    let own: URL;
    try { parsed = new URL(url); own = gitlabBase().url; } catch { return undefined; }
    if (parsed.origin.toLowerCase() !== own.origin.toLowerCase()) return undefined;
    const prefix = `${own.pathname.replace(/\/+$/, '')}/`;
    if (!parsed.pathname.startsWith(prefix)) return undefined;
    const rest = parsed.pathname.slice(prefix.length);
    const [, repo = '', kind, n, run] = /^([^?#]+?)\/-\/(?:(issues|work_items|merge_requests)\/([1-9][0-9]{0,15})$|pipelines\/([1-9][0-9]{0,15})(?:\/|$))/.exec(rest) ?? [];
    if (!run && (parsed.search || parsed.hash)) return undefined;
    const number = Number(n ?? run);
    if (!GITLAB_NAME.test(repo) || !Number.isSafeInteger(number)) return undefined;
    return { repo, kind: run ? 'run' : kind === 'merge_requests' ? 'pullRequest' : 'issue', number };
  },
};

// GitLab's access levels (https://docs.gitlab.com/api/access_requests/): 10 Guest, 15 Planner, 20 Reporter, 30 Developer, 40 Maintainer, 50 Owner.
const OWNER = 50;
const MAINTAINER = 40;
const DEVELOPER = 30;
export const level = (p: Project) => Math.max(p.permissions?.project_access?.access_level ?? 0, p.permissions?.group_access?.access_level ?? 0);
export const permissionOf = (n: number) => (n >= OWNER ? 'ADMIN' : n >= MAINTAINER ? 'MAINTAIN' : n >= DEVELOPER ? 'WRITE' : n >= 20 ? 'TRIAGE' : n >= 10 ? 'READ' : null);

// GitLab lists no steps: a job whose script failed holds that as its one failed step, without times, as any other failure (a lost runner,
// a time-out) ended outside its code.
const scriptStep = (j: Job): RunStep[] => (j.failure_reason === 'script_failure' && !j.allow_failure ? [{ name: 'script', conclusion: 'failure', startedAt: null, completedAt: null }] : []);
// Why no runner took a job, by its failure_reason (https://docs.gitlab.com/api/jobs/, CommitStatus.failure_reasons): one GitLab gave up
// waiting for, which a retry may start, or one no runner takes until a person changes something.
const NO_RUNNER = ['stuck_pending_with_matching_runners', 'stuck_or_timeout_failure'];
const NEVER_RUNS: Record<string, string> = {
  stuck_pending_no_matching_runners: 'no runner matches its tags', no_matching_runner: 'no runner matches its tags', runner_unsupported: 'no runner supports it',
  ci_quota_exceeded: 'the compute minutes are used up', user_blocked: 'the user who started it is blocked', builds_disabled: 'CI/CD is off for the project',
};
const stoppedOf = (j: Job): StoppedJob[] => {
  const of = (by: StoppedJob['by'], why: string) => [{ name: j.name, endedAt: j.finished_at, by, why }];
  if (j.status === 'canceled') return of('person', 'it was cancelled');
  if (j.status !== 'failed' || j.allow_failure || j.started_at !== null || j.failure_reason === undefined) return [];
  if (NO_RUNNER.includes(j.failure_reason)) return of('runner', 'no runner was free');
  return Object.hasOwn(NEVER_RUNS, j.failure_reason) ? of('blocked', NEVER_RUNS[j.failure_reason]!) : [];
};
// A job's or commit status' state as a check's: one that waits for a manual start is skipped where it may, else it needs an action.
const ended = (status: string, allowFailure: boolean): string | null => {
  switch (status) {
    case 'success': return 'SUCCESS';
    case 'failed': return allowFailure ? 'NEUTRAL' : 'FAILURE';
    case 'canceled': return 'CANCELLED';
    case 'skipped': return 'SKIPPED';
    case 'manual': return allowFailure ? 'SKIPPED' : 'ACTION_REQUIRED';
    default: return null;
  }
};
const checkOf = (c: Job | Status, workflow: string | null, runId: number | null, url: string): Check => {
  const conclusion = ended(c.status, c.allow_failure);
  return { name: c.name, workflow, state: conclusion === null ? 'pending' : 'completed', conclusion, runId, startedAt: c.started_at ?? '', completedAt: c.finished_at ?? '', url, by: null };
};
// The combined state GitLab gives a commit with pipelines; null for one without.
const stateOf = (status: string | null | undefined): CheckState => (!status ? null : ['success', 'skipped'].includes(status) ? 'SUCCESS' : ['failed', 'canceled', 'manual'].includes(status) ? 'FAILURE' : 'PENDING');

// A pipeline as a run. GitLab has one pipeline configuration per project, so every run has workflow id WORKFLOW.
const WORKFLOW = 1;
const workflowOf = (p: Pipeline) => p.name || 'pipeline';
const EVENTS: Record<string, string> = { merge_request_event: 'pull_request', web: 'workflow_dispatch' };
const CONCLUSIONS: Record<string, string> = { success: 'success', failed: 'failure', canceled: 'cancelled', skipped: 'skipped', manual: 'action_required' };

// What holds a merge (detailed_merge_status, https://docs.gitlab.com/api/merge_requests/#merge-status) as GitHub's merge states; any
// other status blocks.
const MERGE_STATES: Record<string, string> = { mergeable: 'CLEAN', conflict: 'DIRTY', need_rebase: 'BEHIND', draft_status: 'DRAFT', unchecked: 'UNKNOWN', checking: 'UNKNOWN', preparing: 'UNKNOWN', approvals_syncing: 'UNKNOWN' };
const mergeState = (mr: MergeRequest) => MERGE_STATES[mr.detailed_merge_status] ?? 'BLOCKED';
const cross = (mr: MergeRequest) => mr.source_project_id !== mr.target_project_id;
const labelled = (mr: MergeRequest) => mr.labels.map((name) => ({ name }));
const author = (mr: MergeRequest) => mr.author && { login: mr.author.username };
const refOf = (mr: MergeRequest): PullRequestRef => ({ number: mr.iid, title: mr.title, url: mr.web_url, headRefName: mr.source_branch, headRefOid: mr.sha ?? '', isCrossRepository: cross(mr), labels: labelled(mr), createdAt: mr.created_at, closedAt: mr.closed_at ?? mr.merged_at });
const reviewOf = (mr: MergeRequest) => (mr.detailed_merge_status === 'not_approved' ? 'REVIEW_REQUIRED' : mr.detailed_merge_status === 'requested_changes' ? 'CHANGES_REQUESTED' : '');
const openOf = (mr: MergeRequest, checks: Check[]): OpenPullRequest => ({
  number: mr.iid, url: mr.web_url, title: mr.title, headRefName: mr.source_branch, headRefOid: mr.sha ?? '', baseRefName: mr.target_branch, isDraft: mr.draft, isCrossRepository: cross(mr), labels: labelled(mr),
  mergeable: mr.has_conflicts || mr.detailed_merge_status === 'conflict' ? 'CONFLICTING' : mergeState(mr) === 'UNKNOWN' ? 'UNKNOWN' : 'MERGEABLE', mergeStateStatus: mergeState(mr), checks, createdAt: mr.created_at, updatedAt: mr.updated_at,
  reviewDecision: reviewOf(mr), author: author(mr),
});

// A bot user GitLab made for a project or group access token; newer versions say bot.
export const isBot = (user: Partial<User> | null) => user?.bot === true || /^(project|group)_\d+_bot/.test(user?.username ?? '');
// The report types of each alert kind.
const REPORTS: Record<AlertKind, string> = { dependabot: 'DEPENDENCY_SCANNING, CONTAINER_SCANNING', 'code-scanning': 'SAST, DAST', 'secret-scanning': 'SECRET_DETECTION' };
// A page of a project's open findings of a kind (https://docs.gitlab.com/api/graphql/reference/#projectvulnerabilities).
const findingsQuery = (kind: AlertKind) => `query($path: ID!, $after: String) { project(fullPath: $path) { vulnerabilities(reportType: [${REPORTS[kind]}], state: [DETECTED, CONFIRMED], first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id severity scanner { name } resolvedOnDefaultBranch location { ... on VulnerabilityLocationDependencyScanning { file dependency { package { name } } } ... on VulnerabilityLocationContainerScanning { dependency { package { name } } } } } } } }`;
// Whether a failed call got one of these HTTP statuses.
const answered = (error: unknown, ...statuses: number[]) => statuses.some((s) => s === (error as { status?: unknown }).status);
// A protected branch's or tag's pattern as a regular expression: * matches any text, slashes too.
const covers = (pattern: string, name: string) => new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name);

// How long a merge request's texts reuse its discussions and the members' associations: the length of one texts read.
const TEXT_MS = 10_000;
// The answers of the reads, apart from the issues' own, so neither provider's reads push out the other's.
const etags: EtagCache = new Map();
// The provider over run, a runner of HTTP requests.
export const gitlab = (run: Run = httpRunner()): RepositoryProvider => {
  const http = gitlabHttp(run, etags);
  // Each read is conditional: GitLab makes the ETag from the whole answer, so a 304 is never out of date.
  const get = <T,>(endpoint: string) => http.get<T>(`/${endpoint}`, { cached: true });
  const text = (endpoint: string) => http.text(`/${endpoint}`);
  // Every page of a list, or its first limit items.
  const all = <T,>(endpoint: string, limit = Infinity) => http.pages<T>(`/${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=${Math.min(100, limit)}`, limit, true);
  const send = <T,>(method: string, endpoint: string, body?: unknown) => http.send<T>(method, `/${endpoint}`, { body }).data;
  // What read gives, or other where GitLab answers one of statuses.
  const unless = <T, O>(statuses: number[], other: O, read: () => T): T | O => {
    try { return read(); } catch (e) {
      if (answered(e, ...statuses)) return other;
      throw e;
    }
  };
  const at = (repo: string) => `projects/${encodeURIComponent(repo)}`;
  const mrNumber = (n: number | string) => {
    const num = String(n);
    if (!MR_NUMBER.test(num)) throw new Error(`invalid merge request number: ${num}`);
    return num;
  };
  const mrAt = (repo: string, n: number | string) => {
    return `${at(repo)}/merge_requests/${mrNumber(n)}`;
  };
  const commitAt = (repo: string, ref: string) => `${at(repo)}/repository/commits/${encodeURIComponent(ref)}`;
  const project = (repo: string) => get<Project>(at(repo));
  const mergeRequest = (repo: string, n: number | string) => get<MergeRequest>(mrAt(repo, n));
  // GitLab keeps each entry of this list for up to 8 hours, past a new head, a finished pipeline or a changed detailed_merge_status, unless
  // the call asks for the labels' details (render_merge_requests in its lib/api/merge_requests.rb).
  const mergeRequests = (repo: string, query: string, limit?: number): MergeRequest[] =>
    all<Omit<MergeRequest, 'labels'> & { labels: { name: string }[] }>(`${at(repo)}/merge_requests?${query}&with_labels_details=true`, limit).map((mr) => ({ ...mr, labels: mr.labels.map((l) => l.name) }));
  const commit = (repo: string, ref: string) => get<Commit>(commitAt(repo, ref));
  const userOf = (login: string) => (validLogin(login) ? get<User[]>(`users?username=${encodeURIComponent(login)}`)[0] : undefined);
  const userId = (login: string) => userOf(login)?.id;
  // Every entry of a commit's tree.
  const treeOf = (repo: string, sha: string) => all<{ id: string; path: string; type: string; mode: string }>(`${at(repo)}/repository/tree?recursive=true&pagination=keyset&ref=${encodeURIComponent(sha)}`);
  const fileText = (repo: string, name: string, ref: string) => text(`${at(repo)}/repository/files/${encodeURIComponent(name)}/raw?ref=${encodeURIComponent(ref)}`);
  const protectedBranches = (repo: string) => all<{ name: string; push_access_levels: { access_level: number | null }[]; allow_force_push: boolean; code_owner_approval_required?: boolean }>(`${at(repo)}/protected_branches`);
  // The rules a protected branch keeps, by GitHub's names: no push, so a merge request only; no force push; no deletion.
  const rulesOf = (b: ReturnType<typeof protectedBranches>[number]) => [...(b.push_access_levels.every((l) => l.access_level === 0) ? ['pull_request'] : []), ...(b.allow_force_push ? [] : ['non_fast_forward']), 'deletion'];

  // The statuses other tools set on a commit. A job is a commit status too, of an older pipeline as well: its target is the job's or build's page.
  const outsideStatuses = (repo: string, sha: string): Status[] => {
    const ownJobs = `${base()}/${repo}/-/jobs/`.toLowerCase();
    const ownBuilds = `${base()}/${repo}/builds/`.toLowerCase();
    return all<Status>(`${commitAt(repo, sha)}/statuses`).filter((s) => {
      const target = (s.target_url ?? '').toLowerCase();
      return !target.startsWith(ownJobs) && !target.startsWith(ownBuilds);
    });
  };
  const statusCheck = (s: Status) => checkOf(s, null, null, s.target_url ?? '');
  // The checks of a commit: the jobs of its newest pipeline per source and ref, and the statuses other tools set on it.
  const commitChecks = (repo: string, sha: string): Check[] => {
    const newest = new Map<string, Pipeline>();
    for (const p of all<Pipeline>(`${at(repo)}/pipelines?sha=${encodeURIComponent(sha)}`)) {
      const key = `${p.source} ${p.ref}`;
      if ((newest.get(key)?.id ?? 0) < p.id) newest.set(key, p);
    }
    return [...[...newest.values()].flatMap((p) => all<Job>(`${at(repo)}/pipelines/${p.id}/jobs?include_retried=false`).map((j) => checkOf(j, workflowOf(p), p.id, j.web_url))), ...outsideStatuses(repo, sha).map(statusCheck)];
  };
  const opened = (repo: string, limit?: number) => mergeRequests(repo, 'state=opened&order_by=created_at&sort=desc&with_merge_status_recheck=true', limit);
  // Has GitLab delete mr's source branch as it merges, by a merge or a train: only then does it retarget the merge requests on that branch
  // (https://docs.gitlab.com/user/project/merge_requests/#update-merge-requests-when-target-branch-merges). Returns mr as it is after.
  const removesBranch = (repo: string, mr: MergeRequest) => (mr.force_remove_source_branch === true ? mr : send<MergeRequest>('PUT', mrAt(repo, mr.iid), { remove_source_branch: true }));
  // The open findings of kind from the page after on; none on Community Edition, whose schema lacks the field.
  const findings = (repo: string, kind: AlertKind, after: string | null = null): Finding[] => {
    const { data, errors } = http.graphql<Findings>(findingsQuery(kind), { path: repo, after });
    if (errors?.some((e) => e.extensions?.fieldName === 'vulnerabilities')) return [];
    if (errors?.length) throw new Error(`GitLab's GraphQL API: ${errors[0]!.message}`);
    const page = data?.project?.vulnerabilities, next = page?.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    return [...page?.nodes ?? [], ...(next ? findings(repo, kind, next) : [])];
  };
  const diffs = (repo: string, n: number, limit?: number) => all<Diff>(`${mrAt(repo, n)}/diffs`, limit);

  // The repository whose commit a pipeline ran: a merge request's pipeline runs in the target project, also for a fork's head.
  const headRepository = (repo: string, p: Pipeline): string | null => {
    const n = /^refs\/merge-requests\/(\d+)\//.exec(p.ref)?.[1];
    if (n === undefined) return repo;
    const mr = mergeRequest(repo, n);
    if (!cross(mr)) return repo;
    return mr.source_project_id === null ? null : unless([404], null, () => get<Project>(`projects/${mr.source_project_id}`).path_with_namespace);
  };
  const runOf = (repo: string, p: Pipeline, attempt: number): CiRun => {
    const conclusion = CONCLUSIONS[p.status] ?? null;
    return {
      id: p.id, name: workflowOf(p), path: '.gitlab-ci.yml', workflowId: WORKFLOW, event: EVENTS[p.source] ?? p.source, status: conclusion ? 'completed' : p.status === 'running' || p.status === 'canceling' ? 'in_progress' : 'queued', conclusion, attempt,
      headSha: p.sha, headRepository: headRepository(repo, p), createdAt: p.created_at, updatedAt: p.updated_at, url: p.web_url,
    };
  };
  // A retry keeps the pipeline and adds a job of the same name, so the attempt is the most jobs one name has.
  const attemptOf = (repo: string, p: Pipeline) => {
    const names = new Map<string, number>();
    for (const j of all<Job>(`${at(repo)}/pipelines/${p.id}/jobs?include_retried=true`)) names.set(j.name, (names.get(j.name) ?? 0) + 1);
    return Math.max(1, ...names.values());
  };

  // Each member's login by access level: an Owner is the contract's OWNER, another member MEMBER, whose write access the caller asks.
  const associations = (repo: string) => {
    const levels = new Map<string, number>();
    for (const m of all<Member>(`${at(repo)}/members/all`)) if (m.state === 'active') levels.set(m.username, Math.max(levels.get(m.username) ?? 0, m.access_level));
    return (login: string | undefined) => { const n = levels.get(login ?? '') ?? 0; return n >= OWNER ? 'OWNER' : n >= 10 ? 'MEMBER' : 'NONE'; };
  };
  const discussions = (repo: string, n: number | string) => all<Discussion>(`${mrAt(repo, n)}/discussions`);
  // A merge request's discussions and the members' associations as a cached texts read takes them: comments, then review comments, in a row.
  const kept = new Map<string, { at: number; value: unknown }>();
  const recent = <T,>(key: string, read: () => T): T => {
    const now = Date.now();
    for (const [k, v] of kept) if (now - v.at >= TEXT_MS) kept.delete(k);
    const hit = kept.get(key);
    if (hit) return hit.value as T;
    const value = read();
    kept.set(key, { at: now, value });
    return value;
  };
  const textsOf = (repo: string, n: number, cached: boolean) => (cached
    ? { notes: recent(`${mrAt(repo, n)} discussions`, () => discussions(repo, n)), of: recent(`${repo} members`, () => associations(repo)) }
    : { notes: discussions(repo, n), of: associations(repo) });

  const provider: RepositoryProvider = {
    ...gitlabLinks,
    login: () => get<User>('user').username,
    account: (of) => {
      const user = of ? userOf(of.login) : get<User>('user');
      if (!user) throw new Error('GitLab names no such account');
      return { host: gitlabBase().url.host, id: String(user.id), login: user.username };
    },
    viewerPermission: (repo) => permissionOf(level(project(repo))) ?? '',
    permission: (repo, login) => {
      const id = userId(login);
      const n = id === undefined ? 0 : unless([404], null, () => get<Member>(`${at(repo)}/members/all/${id}`));
      const granted = n && n.state === 'active' ? n.access_level : 0;
      return granted >= OWNER ? 'admin' : granted >= DEVELOPER ? 'write' : granted >= 10 ? 'read' : 'none';
    },
    admins: (repo) => [...new Set(all<Member>(`${at(repo)}/members/all`).filter((m) => m.state === 'active' && m.access_level >= OWNER).map((m) => m.username))],
    teamMembers: (org, team) => all<Member>(`groups/${encodeURIComponent(team.includes('/') ? team : `${org}/${team}`)}/members/all`).filter((m) => m.state === 'active').map((m) => m.username),
    teamSlug: (_orgId, team) => get<{ full_path: string }>(`groups/${encodeURIComponent(String(team))}`).full_path,
    ownerAccount: (repo) => {
      const { kind, id } = project(repo).namespace;
      return { type: kind === 'user' ? 'User' : 'Organization', id };
    },
    // GitLab gives its limits in response headers alone and answers 429 past them, which holds the calls: a limit whose reset has passed paces nothing.
    rateLimits: () => ({ core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }),

    // A Maintainer changes a project's protection, as a GitHub admin does.
    repository: (repo) => {
      const p = project(repo);
      return { admin: level(p) >= MAINTAINER, defaultBranch: p.default_branch ?? '' };
    },
    repositorySettings: (repo) => ({ mergeNeedsPipeline: project(repo).only_allow_merge_if_pipeline_succeeds ?? null }),
    ...gitlabRuleChanges({ at, send, protectedNames: (repo) => protectedBranches(repo).map((b) => b.name) }),
    visibility: (repo) => visibilityOf(project(repo).visibility),
    // Protected branches and tags, which no one bypasses; one that lets a role push is no pull_request rule. A protected tag's create
    // levels name who may still create it.
    rulesets: (repo) => [
      ...protectedBranches(repo).map((b): Ruleset => ({ target: 'branch', active: true, bypassed: false, include: [`refs/heads/${b.name}`], exclude: [], rules: rulesOf(b) })),
      ...all<{ name: string; create_access_levels: { access_level: number | null }[] }>(`${at(repo)}/protected_tags`).map((t): Ruleset => ({ target: 'tag', active: true, bypassed: false, include: [`refs/tags/${t.name}`], exclude: [], rules: ['update', 'deletion', ...(t.create_access_levels.every((l) => l.access_level === 0) ? ['creation'] : [])] })),
    ],
    // The protected branches that cover branch, the project's merge settings, its approval rules and its push rule (both Premium). Approvals are required by rule, not by the files changed, so no
    // reviewer is required by file pattern, but for the CODEOWNERS groups of a branch that requires code owner approval; a required pipeline is one, not a named check, and shows in the merge state.
    branchRules: (repo, branch) => {
      const r = noRules();
      const p = project(repo);
      for (const b of protectedBranches(repo).filter((b) => covers(b.name, branch))) {
        r.noDeletion = true;
        r.noForcePush ||= !b.allow_force_push;
        r.codeOwners ||= b.code_owner_approval_required === true;
      }
      // A branch that requires code owner approval (Premium) asks the groups its CODEOWNERS sections name, for the paths each entry names.
      if (r.codeOwners) try {
        const owners = CODEOWNERS_FILES.reduce<string | null>((found, f) => found ?? unless([404], null, () => fileText(repo, f, branch)), null);
        const groups = new Map<string, number | null>();
        const groupId = (path: string) => groups.has(path) ? groups.get(path)! : groups.set(path, unless([403, 404], null, () => get<{ id: number }>(`groups/${encodeURIComponent(path)}`)?.id ?? null)).get(path)!;
        r.requiredReviewers = codeOwnerEntries(owners ?? '').flatMap((e) => e.owners.flatMap((o) => { const team = groupId(o); return team === null ? [] : [{ patterns: e.patterns, team }]; }));
      } catch { r.unread.push('code owner reviewers'); }
      r.linearHistory = p.merge_method === 'ff';
      r.upToDate = p.merge_method === 'ff' || p.merge_method === 'rebase_merge';
      if (p.merge_trains_enabled === true) r.queue = { kind: 'train', method: null, groupSize: null, timeoutMinutes: null };
      r.resolvedThreads = p.only_allow_merge_if_all_discussions_are_resolved === true;
      // A tier without approval rules refuses them too: the project carries approvals_before_merge only where its tier has them
      // (https://gitlab.com/gitlab-org/gitlab/-/blob/master/ee/lib/ee/api/entities/project.rb), so only there is a 403 named unread.
      const approvals = unless([404], [], () => unless([403], undefined, () => all<{ approvals_required: number }>(`${at(repo)}/approval_rules`)));
      if (approvals === undefined && 'approvals_before_merge' in p) r.unread.push('approval rules');
      r.approvals = Math.max(0, ...(approvals ?? []).map((a) => a.approvals_required));
      // A push rule needs the Maintainer role to read: a 403 is named unread, a 404 (a tier without push rules) reads as none.
      const push = unless([404], null, () => unless([403], undefined, () => get<PushRule | null>(`${at(repo)}/push_rule`)));
      if (push === undefined) r.unread.push('push rule');
      r.signedCommits = push?.reject_unsigned_commits === true;
      if (push?.commit_message_regex) r.commitPattern.push({ operator: 'regex', pattern: push.commit_message_regex, negate: false });
      if (push?.commit_message_negative_regex) r.commitPattern.push({ operator: 'regex', pattern: push.commit_message_negative_regex, negate: true });
      if (push?.branch_name_regex) r.branchPattern.push({ operator: 'regex', pattern: push.branch_name_regex, negate: false });
      return r;
    },
    latestRelease: (repo) => all<{ tag_name: string }>(`${at(repo)}/releases?order_by=released_at&sort=desc`, 1)[0]?.tag_name ?? null,
    // shortcut: the project's newest 100 successful deployments, as the API filters by no commit; read more once a busy project's preview is missed.
    previewUrl: (repo, sha) => firstHttps(all<{ sha: string; environment: { external_url?: string | null } | null }>(`${at(repo)}/deployments?status=success&order_by=id&sort=desc`, 100).filter((d) => d.sha === sha).map((d) => d.environment?.external_url)),
    branchTip: (repo, branch) => get<{ commit: { id: string } }>(`${at(repo)}/repository/branches/${encodeURIComponent(branch)}`).commit.id,
    branchHead: (repo, branch) => unless([404], null, () => get<{ commit: { id: string } }>(`${at(repo)}/repository/branches/${encodeURIComponent(branch)}`).commit.id),
    commit: (repo, sha) => { const c = commit(repo, sha); return { message: c.message, date: c.committed_date }; },
    commitDate: (repo, sha) => commit(repo, sha).committed_date ?? '',
    commitParents: (repo, sha) => commit(repo, sha).parent_ids,
    compareStatus: (repo, from, to) => {
      const [a, b] = [commit(repo, from).id, commit(repo, to).id];
      if (a === b) return 'identical';
      const shared = unless([404], null, () => get<Commit>(`${at(repo)}/repository/merge_base?refs[]=${encodeURIComponent(a)}&refs[]=${encodeURIComponent(b)}`).id);
      return shared === a ? 'ahead' : shared === b ? 'behind' : 'diverged';
    },
    // null where GitLab cut the comparison short: the files it leaves out would go unjudged.
    comparedFiles: (repo, from, to) => {
      const { diffs: files, compare_timeout: cut } = get<{ diffs?: Diff[]; compare_timeout?: boolean }>(`${at(repo)}/repository/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (cut !== false || !Array.isArray(files)) return null;
      return files.map((d): ComparedFile => {
        const patch = !d.collapsed && !d.too_large && d.diff.startsWith('@@') ? d.diff : null;
        return { path: d.new_path, previousPath: d.renamed_file ? d.old_path : null, status: d.new_file ? 'added' : d.deleted_file ? 'removed' : d.renamed_file ? 'renamed' : 'modified', additions: (patch ?? '').split('\n').filter((line) => line.startsWith('+')).length, patch };
      });
    },
    treeFiles: (repo, ref) => all<{ type: string; path: string }>(`${at(repo)}/repository/tree?recursive=true&pagination=keyset&ref=${encodeURIComponent(ref)}`).filter((f) => f.type === 'blob').map((f) => f.path),
    treeLinks: (repo, sha) => ({ truncated: false, links: treeOf(repo, sha).filter((f) => f.mode === '120000').map((f): [string, string] => [f.path, f.id]) }),
    treeBlobs: (repo, sha, name) => ({ truncated: false, blobs: treeOf(repo, sha).filter((f) => f.type === 'blob' && f.mode !== '120000' && mayBeNamed(f.path, name)).map((f): [string, string] => [f.path, f.id]) }),
    blobText: (repo, sha) => text(`${at(repo)}/repository/blobs/${encodeURIComponent(sha)}/raw`),
    folderFiles: (repo, folder) => all<{ type: string; name: string }>(`${at(repo)}/repository/tree?pagination=keyset&path=${encodeURIComponent(folder)}`).filter((f) => f.type === 'blob').map((f) => f.name),
    rawFile: (repo, name) => fileText(repo, name, 'HEAD'),

    triggerEvents: (...ask) => repositoryEvents(() => provider, {
      pulls: (repo, since) => mergeRequests(repo, `state=all&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, 100).map((mr) => ({
        number: mr.iid, title: mr.title, url: mr.web_url, base: mr.target_branch, author: mr.author?.username ?? null, labels: mr.labels, created: mr.created_at, closed: mr.closed_at, merged: mr.merged_at,
      })),
      // The open merge requests, newest first, with whether each conflicts and, where checked is set, the checks of the head pipeline of the PER_POLL newest updated.
      open: (repo, _since, checked) => mergeRequests(repo, 'state=opened&order_by=updated_at&sort=desc', 100).map((mr, i) => ({
        number: mr.iid, title: mr.title, url: mr.web_url, base: mr.target_branch, labels: mr.labels, head: mr.sha ?? '', updated: mr.updated_at, conflicted: mr.has_conflicts,
        checks: checked && mr.sha && i < PER_POLL ? commitChecks(repo, mr.sha) : null,
      })),
      // Each recently updated merge request's system notes: a draft marked ready, a review requested and an approval.
      pullEvents: (repo, since, event) => mergeRequests(repo, `state=all&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, PER_POLL)
        .flatMap((mr) => all<Note>(`${at(repo)}/merge_requests/${mr.iid}/notes?sort=desc&order_by=created_at`, 100).filter((n) => n.system).flatMap((n) => noteEvents(mr, n, event))),
      releases: (repo) => all<{ tag_name: string; name: string | null; released_at: string | null; upcoming_release?: boolean; _links?: { self?: string } }>(`${at(repo)}/releases?order_by=released_at&sort=desc`, 100).map((r) => ({
        id: r.tag_name, title: r.name || r.tag_name, url: r['_links']?.self ?? '', at: r.upcoming_release ? null : r.released_at,
      })),
      runs: (repo, since) => {
        // A merge request's pipeline runs on refs/merge-requests/<n>/head: its branch is the merge request's source branch, read once
        // per merge request, and a fork's merge request runs a fork's code. One whose merge request it cannot read counts as a fork's.
        const mrs = new Map<string, MergeRequest | null>();
        // A tag's pipeline names the tag in ref, and only this scope tells which are tags.
        // shortcut: the latest pipeline of each tag that still exists only: an older one of a tag, and one of a tag since deleted, count as a
        // branch's; read each pipeline's own tag field once one such starts a flow.
        const tags = new Set(all<Pipeline>(`${at(repo)}/pipelines?scope=tags&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, 100).map((p) => p.id));
        return all<Pipeline & { iid?: number }>(`${at(repo)}/pipelines?scope=finished&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, 100).map((p) => {
          const n = /^refs\/merge-requests\/(\d+)\//.exec(p.ref)?.[1];
          const mr = n === undefined ? undefined : mrs.has(n) ? mrs.get(n)! : mrs.set(n, unless([403, 404], null, () => mergeRequest(repo, n))).get(n)!;
          return {
            id: p.id, attempt: 1, workflow: workflowOf(p), branch: mr?.source_branch ?? (tags.has(p.id) ? null : p.ref), conclusion: CONCLUSIONS[p.status]?.replaceAll('_', '-') ?? null, at: p.updated_at, url: p.web_url, number: p.iid ?? p.id,
            fork: mr === null || (mr !== undefined && cross(mr)),
          };
        });
      },
    }, 'GitLab')(...ask),
    pullRequests: (repo, { state, head, author: by, limit = 30 }) => mergeRequests(repo, `state=${state === 'open' ? 'opened' : state}&order_by=created_at&sort=desc${head === undefined ? '' : `&source_branch=${encodeURIComponent(head)}`}${by === undefined ? '' : `&author_username=${encodeURIComponent(by)}`}`, limit).map(refOf),
    openPullRequestList: (repo, limit) => opened(repo, limit).map((mr) => {
      const files = diffs(repo, mr.iid, 100).map((d) => ({ path: d.new_path }));
      // changes_count reads 1000+ at GitLab's limit.
      return { ...openOf(mr, mr.sha ? commitChecks(repo, mr.sha) : []), files, changedFiles: files.length < 100 ? files.length : parseInt(mergeRequest(repo, mr.iid).changes_count ?? '', 10) || files.length };
    }),
    pullRequest: (repo, n) => {
      const mr = mergeRequest(repo, n);
      return {
        number: mr.iid, url: mr.web_url, title: mr.title, state: mr.state === 'merged' ? 'MERGED' : mr.state === 'closed' ? 'CLOSED' : 'OPEN', author: author(mr), body: mr.description ?? '', headRefName: mr.source_branch, headRefOid: mr.sha ?? '', baseRefName: mr.target_branch, isDraft: mr.draft, isCrossRepository: cross(mr),
        labels: labelled(mr), mergeStateStatus: mergeState(mr), reviewDecision: reviewOf(mr), autoMerge: Boolean(mr.auto_merge || mr.merge_when_pipeline_succeeds), createdAt: mr.created_at, closedAt: mr.closed_at ?? mr.merged_at, mergedAt: mr.merged_at,
        // A fast-forward merge makes no commit of its own: the head is the branch's.
        mergeCommit: mr.state === 'merged' ? mr.merge_commit_sha ?? mr.squash_commit_sha ?? mr.sha : null,
      };
    },
    // GitLab lists a merge request's commits newest first.
    pullRequestCommits: (repo, n) => all<Commit>(`${mrAt(repo, n)}/commits`).map((c) => c.id).toReversed(),
    // By its link: an issue of another tracker is left out.
    closingIssues: (repo, n) => all<{ web_url?: string }>(`${mrAt(repo, n)}/closes_issues`).flatMap((i) => { const found = gitlabLinks.parseWebUrl(i.web_url ?? ''); return found?.kind === 'issue' ? [{ repo: found.repo, number: found.number }] : []; }),
    pullRequestState: (repo, n) => { const { state } = mergeRequest(repo, n); return { state: state === 'merged' || state === 'closed' ? 'closed' : 'open', merged: state === 'merged' }; },
    // The merge of the head into the target's tip, which GitLab makes on this read; it answers 400 for a merge request it cannot merge.
    testMerge: (repo, n) => ({ merge: unless([400], '', () => get<{ commit_id: string }>(`${mrAt(repo, n)}/merge_ref`).commit_id), head: mergeRequest(repo, n).sha ?? '' }),
    pullRequestFiles: (repo, n) => diffs(repo, n).flatMap((d) => (d.old_path === d.new_path ? [d.new_path] : [d.new_path, d.old_path])),
    // GitLab answers 404 for an unsigned commit.
    commitVerifications: (repo, n) => all<Commit>(`${mrAt(repo, n)}/commits`).map((c) => String(unless([404], '', () => get<{ verification_status: string }>(`${commitAt(repo, c.id)}/signature`).verification_status).startsWith('verified'))).toReversed(),
    createPullRequest: (repo, head, base, title, body) => send<MergeRequest>('POST', `${at(repo)}/merge_requests`, { source_branch: head, target_branch: base, title, description: inert(body) }).web_url,
    editPullRequestBody: (repo, n, body) => { send('PUT', mrAt(repo, n), { description: inert(body) }); },
    // https://docs.gitlab.com/api/project_markdown_uploads/: the answered url is a path of the project, so it names no host.
    uploadPullRequestImages: (repo, n, bodyFile, files) => uploadImages(bodyFile, files, (file) => {
      const { url } = http.send<{ url?: unknown }>('POST', `/${at(repo)}/uploads`, fileForm('file', file)).data;
      if (typeof url !== 'string' || !/^\/uploads\/[0-9a-f]+\/[\w.-]+$/.test(url)) throw new Error('the address of the upload is no upload of the project');
      return url;
    }, (body) => { send('PUT', mrAt(repo, n), { description: inert(body) }); }),
    // GitLab stacks a merge request on the open one whose source branch it targets
    // (https://docs.gitlab.com/user/project/merge_requests/reviews/stacked_merge_requests/), so no call links the two: the lower one is set to
    // take its branch along as it merges. One that merged before, with its branch kept, retargets nothing more: n is retargeted here.
    stackPullRequest: (repo, below, n) => {
      const lower = mergeRequest(repo, below), part = mergeRequest(repo, n);
      if (lower.state === 'merged' && part.target_branch === lower.target_branch) return;
      if (lower.state === 'closed' || cross(lower) || part.target_branch !== lower.source_branch) throw new Error(`merge request !${n} into ${part.target_branch} is not on the branch of an open !${below}`);
      const now = lower.state === 'merged' ? lower : removesBranch(repo, lower);
      if (now.state === 'merged') send('PUT', mrAt(repo, n), { target_branch: now.target_branch });
    },
    pageReads: () => { throw new Error('the GitLab provider reads no page data in one call'); },
    projectFacts: () => { throw new Error('the GitLab provider reads no project facts'); },
    // GitLab merges a stack from the bottom up, one merge request at a time: only the bottom one targets the default branch. A project with
    // merge trains takes it into the train. A train that gives no entry at head throws; the caller then turns its auto-merge off, which
    // takes it out.
    mergeStack: (repo, n, head) => {
      const { default_branch: landing, merge_trains_enabled: train } = project(repo), mr = mergeRequest(repo, n);
      if (mr.target_branch !== landing) throw new Error(`merge request !${n} goes into ${mr.target_branch}, not the default branch: the one below it merges first`);
      if (mergeRequests(repo, `state=opened&target_branch=${encodeURIComponent(mr.source_branch)}`, 1).length) removesBranch(repo, mr);
      if (train !== true) {
        provider.mergePullRequest(repo, n, head);
        return 'merged';
      }
      const entry = provider.enqueuePullRequest(repo, n, head);
      if (entry !== head) throw new Error(entry === null ? 'the merge train gave no entry' : `its head was ${entry} after it joined the merge train, not ${head}`);
      return 'queued';
    },
    // A fork's branch may share its name with one of the project, and stacks nothing.
    stackBelow: (repo, n) => {
      const mr = mergeRequest(repo, n), open = (filter: string, branch: string) => mergeRequests(repo, `state=opened&${filter}=${encodeURIComponent(branch)}`, 100);
      const below = mr.target_branch === project(repo).default_branch ? [] : open('source_branch', mr.target_branch).filter((m) => !cross(m)).map((m) => m.iid);
      return below.length || (!cross(mr) && open('target_branch', mr.source_branch).length) ? below : null;
    },
    // sha pins the head; auto_merge is never sent, so GitLab merges now or refuses.
    mergePullRequest: (repo, n, head) => { send('PUT', `${mrAt(repo, n)}/merge`, { sha: head, squash: true }); },
    // A merge train (GitLab's merge queue, Premium: https://docs.gitlab.com/api/merge_trains/): the project has one, the merge request is
    // in its active cars (a 404 for one that never was). Why a car left: the text of the newest system note
    // that says the merge request was removed from the train (the host's words; unverified), and the commit of its newest train pipeline,
    // which runs on refs/merge-requests/<n>/train.
    mergeQueue: (repo, n) => {
      if (project(repo).merge_trains_enabled !== true) return { required: false, queued: false, removed: null };
      const car = unless([404], null, () => get<{ status: string }>(`${at(repo)}/merge_trains/merge_requests/${mrNumber(n)}`));
      const queued = car !== null && CAR_ACTIVE.includes(car.status);
      if (queued) return { required: true, queued, removed: null };
      const left = all<Note>(`${mrAt(repo, n)}/notes?sort=desc&order_by=created_at`, 100).find((x) => x.system && /removed this merge request from the merge train/i.test(x.body));
      if (!left) return { required: true, queued, removed: null };
      const commit = all<Pipeline>(`${mrAt(repo, n)}/pipelines`, 100).find((x) => x.ref === `refs/merge-requests/${n}/train`)?.sha ?? null;
      return { required: true, queued, removed: { reason: left.body, at: left.created_at, commit } };
    },
    // The head pinned by sha, and no auto_merge: GitLab adds the merge request at once or refuses, as a merge does.
    // The car is read after the add, as GitLab's response shape is not relied on: no active car gives no entry.
    enqueuePullRequest: (repo, n, head) => {
      const car = `${at(repo)}/merge_trains/merge_requests/${mrNumber(n)}`;
      send('POST', car, { sha: head, squash: true });
      const now = unless([404], null, () => get<{ status: string }>(car));
      return now !== null && CAR_ACTIVE.includes(now.status) ? mergeRequest(repo, n).sha ?? null : null;
    },
    // The merge trains API has no removal: cancelling the merge request's auto merge takes it out.
    dequeuePullRequest: (repo, n) => { send('POST', `${mrAt(repo, n)}/cancel_auto_merge`); },
    // GitLab answers 409 for a merge request without one.
    disableAutoMerge: (repo, n) => { if (provider.pullRequest(repo, n).autoMerge) send('POST', `${mrAt(repo, n)}/cancel_auto_merge`); },
    // A merge request's iid is no issue's number: its labels and notes are its own.
    addPullRequestLabel: (repo, n, name) => { send('PUT', mrAt(repo, n), { add_labels: name }); },
    removePullRequestLabel: (repo, n, name) => {
      const label = mergeRequest(repo, n).labels.find((l) => l.toLowerCase() === name.toLowerCase());
      if (label === undefined) throw httpError(404, `Label ${name} is not on ${repo}!${n}`);
      send('PUT', mrAt(repo, n), { remove_labels: label });
    },
    commentPullRequest: (repo, n, body) => `${mergeRequest(repo, n).web_url}#note_${send<Note>('POST', `${mrAt(repo, n)}/notes`, { body: inert(body) }).id}`,
    // GitLab reads a draft from the title's prefix.
    setPullRequestDraft: (repo, n, draft) => {
      const { title, draft: is } = mergeRequest(repo, n);
      if (is !== draft) send('PUT', mrAt(repo, n), { title: draft ? `Draft: ${title}` : title.replace(/^(?:\s*(?:\[draft\]|\(draft\)|draft:))+\s*/i, '') });
    },
    pullRequestDraftedAt: (repo, n) => all<Note>(`${mrAt(repo, n)}/notes?sort=desc&order_by=created_at`, 100).find((x) => x.system && x.body.startsWith('marked this merge request as **draft**'))?.created_at ?? null,
    pullRequestChecks: (n, repo) => {
      const own = repo ?? originFromCwd(gitlabLinks);
      const mr = mergeRequest(own, n);
      return mr.sha ? commitChecks(own, mr.sha) : [];
    },

    requestedReviewers: (repo, n) => ({ users: get<Reviewer[]>(`${mrAt(repo, n)}/reviewers`).filter((r) => ['unreviewed', 'review_started'].includes(r.state)).map((r) => r.user.username), teams: [] }),
    // An approval stands for head when it came after GitLab saw that head; a change request stands until its reviewer reviews again.
    reviewersAt: (repo, n, head) => {
      const since = all<{ head_commit_sha: string; created_at: string }>(`${mrAt(repo, n)}/versions`).find((v) => v.head_commit_sha === head)?.created_at;
      const approved = since === undefined ? [] : get<{ approved_by: { user: User; approved_at?: string }[] }>(`${mrAt(repo, n)}/approvals`).approved_by.filter((a) => Date.parse(a.approved_at ?? '') >= Date.parse(since)).map((a) => a.user.username);
      return [...approved, ...get<Reviewer[]>(`${mrAt(repo, n)}/reviewers`).filter((r) => r.state === 'requested_changes').map((r) => r.user.username)];
    },
    // reviewer_ids replaces the list, so the reviewers there stay in it. GitLab asks no group for a review.
    requestReviewers: (repo, n, { users, teams }) => {
      if (teams.length) throw new Error(`GitLab requests a review of users, not of groups: ${teams.join(', ')}`);
      const ids = users.map((u) => { const id = userId(u); if (id === undefined) throw new Error(`GitLab has no user ${u}`); return id; });
      send('PUT', mrAt(repo, n), { reviewer_ids: [...new Set([...get<Reviewer[]>(`${mrAt(repo, n)}/reviewers`).map((r) => r.user.id), ...ids])] });
    },
    // GitLab keeps no review texts: an approval and a change request are each a review without one. A reviewer's created_at is when
    // they became one, so a change request is dated by the newest system note of theirs that says so.
    reviews: (repo, n, cached) => {
      const requested = get<Reviewer[]>(`${mrAt(repo, n)}/reviewers`).filter((r) => r.state === 'requested_changes');
      const { notes, of } = requested.length ? textsOf(repo, n, cached) : { notes: [], of: associations(repo) };
      const system = notes.flatMap((d) => d.notes).filter((c) => c.system && c.body === 'requested changes');
      const requestedAt = (r: Reviewer) => system.filter((c) => c.author?.username === r.user.username).map((c) => c.created_at).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? r.created_at;
      const url = gitlabLinks.webUrl(repo, { kind: 'pullRequest', number: n });
      const post = (user: User, when: string, state: string) => ({ author: user.username, association: of(user.username), body: '', at: when, url, state, editors: [] });
      return [
        ...get<{ approved_by: { user: User; approved_at?: string }[] }>(`${mrAt(repo, n)}/approvals`).approved_by.map((a) => post(a.user, a.approved_at ?? '', 'APPROVED')),
        ...requested.map((r) => post(r.user, requestedAt(r), 'CHANGES_REQUESTED')),
      ];
    },
    reviewComments: (repo, n, cached) => {
      const { notes, of } = textsOf(repo, n, cached);
      const url = gitlabLinks.webUrl(repo, { kind: 'pullRequest', number: n });
      return notes.flatMap((d) => d.notes.filter((c) => c.type === 'DiffNote' && !c.system).map((c) => ({ author: c.author?.username ?? null, association: of(c.author?.username), body: c.body, at: c.created_at, url: `${url}#note_${c.id}`, editors: noteEditors(c), thread: String(d.notes[0]!.id), bot: isBot(c.author), path: c.position?.new_path ?? c.position?.old_path ?? null, line: c.position?.new_line ?? c.position?.old_line ?? null, commit: c.position?.head_sha ?? null })));
    },
    // Its notes outside a diff, which GitLab keeps beside the issues' under the merge request's own iid.
    pullRequestComments: (repo, n, cached) => {
      const { notes, of } = textsOf(repo, n, cached);
      const url = gitlabLinks.webUrl(repo, { kind: 'pullRequest', number: n });
      return notes.flatMap((d) => d.notes.filter((c) => c.type !== 'DiffNote' && !c.system).map((c) => ({ author: c.author?.username ?? null, association: of(c.author?.username), body: c.body, at: c.created_at, url: `${url}#note_${c.id}`, editors: noteEditors(c), ...(c.resolvable ? { thread: String(d.notes[0]!.id) } : {}) })))
        .sort((a, b) => a.at.localeCompare(b.at));
    },
    pullRequestLabelEvents: (repo, n) => all<{ created_at: string; action: string; label?: { name: string } | null; user?: { username?: string } | null }>(`${mrAt(repo, n)}/resource_label_events`)
      .flatMap((e) => (e.label?.name && (e.action === 'add' || e.action === 'remove') ? [{ event: e.action === 'add' ? 'labeled' as const : 'unlabeled' as const, label: e.label.name, at: e.created_at, by: e.user?.username ?? null }] : []))
      .sort((a, b) => a.at.localeCompare(b.at)),
    unresolvedThreads: (named, n) => {
      const repo = named ?? originFromCwd(gitlabLinks);
      const open = discussions(repo, n).filter((d) => d.notes.some((c) => c.resolvable && !c.resolved));
      if (!open.length) return [];
      const mr = mergeRequest(repo, n);
      return open.map((d) => {
        const first = d.notes[0]!;
        const last = d.notes.at(-1)!;
        return {
          // resolveThread takes the id alone, so it names the merge request too.
          id: `${mrAt(repo, n)}/discussions/${d.id}`, comment: String(first.id), bot: isBot(first.author), author: first.author?.username ?? null, path: first.position?.new_path ?? first.position?.old_path ?? '', line: first.position?.new_line ?? first.position?.old_line ?? null, ...(first.position?.new_line == null && first.position?.old_line != null ? { left: true as const } : {}),
          outdated: first.position != null && first.position.head_sha !== mr.sha, url: `${mr.web_url}#note_${first.id}`, body: first.body, answeredBy: d.notes.length > 1 && last.body.split('\n').some((l) => l.trim() === AGENT_LINE) ? last.author?.username ?? null : null,
        };
      });
    },
    approvePullRequest: () => { throw new Error('the watcher approves no merge request of GitLab'); },
    dismissApprovals: () => { throw new Error('the watcher approves no merge request of GitLab'); },
    reviewPullRequest(repo, n, _head, body, comments) { this.commentPullRequest(repo, n, asOneComment(body, comments)); },
    replyInThread: (named, n, comment, body) => {
      const repo = named ?? originFromCwd(gitlabLinks);
      const thread = discussions(repo, n).find((d) => d.notes.some((c) => String(c.id) === String(comment)));
      if (!thread) throw new Error(`merge request ${n} has no thread with comment ${comment}`);
      return `${mergeRequest(repo, n).web_url}#note_${send<Note>('POST', `${mrAt(repo, n)}/discussions/${encodeURIComponent(thread.id)}/notes`, { body: inert(body) }).id}`;
    },
    resolveThread: (id) => {
      if (!DISCUSSION_ID.test(id) || id.includes('..') || /%2e/i.test(id)) throw new Error(`invalid GitLab discussion thread id: ${id}`);
      send('PUT', id, { resolved: true });
    },

    runHeadRepository: (repo, id) => headRepository(repo, get<Pipeline>(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}`)) ?? '',
    headRuns: (repo, head) => all<Pipeline>(`${at(repo)}/pipelines?sha=${encodeURIComponent(head)}`).map((p) => runOf(repo, p, attemptOf(repo, p))),
    branchRuns: (repo, branch) => all<Pipeline>(`${at(repo)}/pipelines?ref=${encodeURIComponent(branch)}`).map((p) => runOf(repo, p, 1)),
    completedRuns: (repo, branch) => all<Pipeline>(`${at(repo)}/pipelines?ref=${encodeURIComponent(branch)}&scope=finished`, 100).map((p) => runOf(repo, p, 1)),
    activeWorkflows: () => [WORKFLOW],
    runJobs: (repo, id) => all<Job>(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}/jobs`).map((j) => ({ id: j.id, name: j.name, conclusion: ended(j.status, j.allow_failure)?.toLowerCase() ?? null, startedAt: j.started_at, completedAt: j.finished_at, steps: scriptStep(j) })),
    jobLog: (repo, id) => text(`${at(repo)}/jobs/${encodeURIComponent(String(id))}/trace`),
    stoppedJobs: (repo, id) => all<Job>(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}/jobs`).flatMap(stoppedOf),
    rerunFailed: (repo, id) => { send('POST', `${at(repo)}/pipelines/${encodeURIComponent(String(id))}/retry`); },
    // Below Ultimate GitLab lists none or refuses. A finding the newest scan of the default branch no longer has stays in the state
    // detected until a person resolves it, so it is left out here.
    alerts: (repo, kind) => unless([403, 404], [], () => findings(repo, kind)).filter((f) => !f.resolvedOnDefaultBranch).map((f) => {
      const severity = f.severity?.toLowerCase() ?? '';
      return { number: Number(/\d+$/.exec(f.id)?.[0]), severity: (SEVERITIES as readonly string[]).includes(severity) ? severity : null, ecosystem: null, package: f.location?.dependency?.package?.name ?? null, manifest: f.location?.file ?? null, patched: null, tool: f.scanner?.name ?? null, createdAt: null };
    }),
    // GitLab names no patched version, so nothing asks which fix it brings itself.
    alertTool: () => 'none',
    alertUpdates: () => ({}),

    // The projects the authenticated user is a member of, below owner and its subgroups.
    ownerRepositories: (owner) => all<Project>('projects?membership=true').filter((p) => `${p.namespace.full_path}/`.toLowerCase().startsWith(`${owner}/`.toLowerCase())).map((p) => ({ nameWithOwner: p.path_with_namespace, isArchived: p.archived, isFork: Boolean(p.forked_from_project), viewerPermission: permissionOf(level(p)) })),
    defaultBranch: (repo, paths) => {
      const found = unless([404], null, () => project(repo));
      if (!found) throw new Error(REPOSITORY_GONE);
      const name = found.default_branch;
      if (!name) return null;
      const commits = all<Commit>(`${at(repo)}/repository/commits?ref_name=${encodeURIComponent(name)}`, 100);
      const oid = commits[0]?.id;
      if (oid === undefined) return null;
      const files = paths.map((file): string | null | false => {
        const text = unless([404], null, () => fileText(repo, file, oid));
        return text !== null && /[\0�]/.test(text) ? false : text;
      });
      // A project's or group's bot commits by its noreply address.
      return { name, head: { oid, state: stateOf(commit(repo, oid).status), history: commits.map((c) => ({ oid: c.id, bot: /^(project|group)_\d+_bot/.test(c.author_email ?? '') })) }, files, ...(found.archived && { archived: true as const }) };
    },
    defaultBranchHead: (repo) => { const name = project(repo).default_branch; return name ? get<{ commit: { id: string } }>(`${at(repo)}/repository/branches/${encodeURIComponent(name)}`).commit.id : null; },
    openPullRequests: (asks) => asks.map(({ repo, list }) => unless([404], null, () => {
      const { default_branch: name, archived } = project(repo);
      const tip = name ? commit(repo, name) : null;
      const mrs = opened(repo);
      return { ...(archived && { archived: true as const }), count: mrs.length, prs: list > 0 ? mrs.slice(0, list).map((mr) => openOf(mr, mr.sha ? commitChecks(repo, mr.sha) : [])) : null, head: tip && { oid: tip.id, state: stateOf(tip.status) } };
    })),
    commitChecks,
    checkDetails: (repo, sha) => outsideStatuses(repo, sha).map((s) => statusDetail(statusCheck(s), s.description)),
    recentPullRequestChecks: (repo) => mergeRequests(repo, 'state=all&order_by=updated_at&sort=desc', 20).filter((mr) => mr.sha && ['opened', 'merged'].includes(mr.state)).flatMap((mr) => commitChecks(repo, mr.sha!)),
    headFiles: (repo, numbers) => numbers.flatMap((number) => unless([404], [], () => [{ number, head: mergeRequest(repo, number).sha ?? '', files: diffs(repo, number, 100).map((d) => d.new_path) }])),
    pullRequestDigest: (repo, numbers) => JSON.stringify(numbers.map((n) => unless([404], null, () => {
      const mr = mergeRequest(repo, n);
      return [mr.sha, mr.state, mr.draft, mr.detailed_merge_status, mr.updated_at, mr.sha ? all<Status>(`${commitAt(repo, mr.sha)}/statuses?all=true`).map((s) => `${s.id} ${s.status}`) : []];
    }))),

  };
  return provider;
};
