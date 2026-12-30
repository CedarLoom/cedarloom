// What the parts of the Gitea and Forgejo providers share: the REST types, checked path segments, and the client of the API (/api/v1).
import { giteaBase, type GiteaFlavor, GITEA_PART, giteaVars } from '@cedarloom/contracts/origins';
import { type Editor, type Run, UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import { type Access, type EtagCache, httpClient, httpError, isNotFound, nextLink } from '@cedarloom/providers/tracker/http';
import { lackedRights, rightsText } from '@cedarloom/providers/tracker/rights';
import { keep } from '@cedarloom/config/policy';

export type GtUser = { id?: number; login: string; is_admin?: boolean } | null;
export type GtRepo = { full_name: string; default_branch?: string; private?: boolean; empty?: boolean; archived?: boolean; fork?: boolean; owner?: { id?: number; login?: string; is_admin?: boolean; type?: string; visibility?: string }; permissions?: { admin?: boolean; push?: boolean; pull?: boolean } };
export type GtBranch = { name: string; commit: { id: string } };
export type GtBranchProtection = { branch_name?: string; rule_name?: string; enable_push?: boolean; enable_push_whitelist?: boolean; push_whitelist_usernames?: string[] | null; push_whitelist_teams?: string[] | null; enable_merge_whitelist?: boolean; merge_whitelist_usernames?: string[] | null; merge_whitelist_teams?: string[] | null; block_admin_merge_override?: boolean; apply_to_admins?: boolean; enable_status_check?: boolean; block_on_rejected_reviews?: boolean; block_on_outdated_branch?: boolean; required_approvals?: number; status_check_contexts?: string[]; require_signed_commits?: boolean; enable_force_push?: boolean };
export type GtTagProtection = { name_pattern: string; whitelist_usernames?: string[] | null; whitelist_teams?: string[] | null };
export type GtCommit = { sha: string; commit: { message: string; committer?: { date?: string }; author?: { date?: string; email?: string }; verification?: { verified?: boolean } }; parents?: { sha: string }[]; author?: GtUser };
// files (of the comparison on Forgejo alone, of each commit on both) name a rename as a file added and one removed.
type GtListed = { filename: string; status?: string }[];
export type GtCompare = { total_commits?: number; commits?: (GtCommit & { files?: GtListed | null })[]; files?: GtListed | null };
export type GtTree = { truncated?: boolean; tree: { path: string; type: string; mode: string; sha: string }[] };
export type GtBlob = { content?: string; encoding?: string };
export type GtContent = { name: string; type: string; content?: string; encoding?: string };
export type GtLabel = { id: number; name: string };
export type GtPr = {
  number: number; title: string; body?: string | null; state: string; html_url: string; draft?: boolean; merged?: boolean;
  mergeable?: boolean | null; mergeable_state?: string; merge_base?: string; merge_commit_sha?: string | null; created_at: string; updated_at: string; closed_at?: string | null; merged_at?: string | null;
  user?: GtUser; labels?: GtLabel[]; changed_files?: number; requested_reviewers?: GtUser[]; requested_reviewers_teams?: { name?: string; slug?: string }[];
  head?: { ref?: string; label?: string; sha?: string; repo?: { full_name?: string } | null } | null;
  base?: { ref?: string; sha?: string; repo?: { full_name?: string } | null } | null;
};
// The head branch: once it is deleted, as Gitea 29 does at each merge in a new repository, the host names the ref refs/pull/<n>/head and
// the branch in label alone, which is empty for an AGit pull request, as that has no branch.
export const headBranch = (pr: Pick<GtPr, 'head'>): string => (pr.head?.ref?.startsWith('refs/pull/') && pr.head.label) || pr.head?.ref || '';
export type GtPrFile = { filename: string; previous_filename?: string; status?: string };
export type GtStatus = { id?: number; status?: string; state?: string; context?: string; target_url?: string; description?: string; created_at?: string; updated_at?: string };
export type GtCombinedStatus = { state?: string; statuses?: GtStatus[] };
// Gitea and Forgejo name no editor of a body or comment, and an issue's update time moves with any activity: a text changed since it was
// created counts as edited by an unknown account, but for an issue whose body edits the host counts (textEditors).
export const editorsOf = (item: { created_at: string; updated_at?: string }): Editor[] => (item.updated_at !== undefined && item.updated_at === item.created_at ? [] : [UNKNOWN_EDITOR]);
export type GtReview = { id: number; user?: GtUser; body?: string; state: string; dismissed?: boolean; commit_id?: string; submitted_at?: string; html_url?: string };
export type GtReviewComment = {
  id: number; user?: GtUser; body: string; path?: string; position?: number; original_position?: number; diff_hunk?: string;
  commit_id?: string; original_commit_id?: string; created_at: string; updated_at?: string; html_url?: string; resolver?: GtUser;
};

// A run of Gitea's: path is its workflow's file name and the ref it ran on (ci.yml@refs/heads/main), display_title the commit's.
export type GtActionRun = {
  id: number; path?: string; event?: string; status?: string; conclusion?: string | null;
  run_attempt?: number; run_number?: number; head_sha?: string; head_branch?: string; created_at?: string; updated_at?: string; html_url?: string;
  repository?: { full_name?: string } | null; head_repository?: { full_name?: string } | null;
};
// A run of Forgejo's, which names no workflow name, conclusion, head branch or head repository: status is the conclusion once it
// ended, workflow_id the workflow's file name, prettyref the branch or tag, `#<n>` for a pull request's run, whose event_payload
// (JSON text) names the head.
export type GtForgejoRun = { id: number; workflow_id: string; status: string; commit_sha: string; event: string; trigger_event?: string; prettyref?: string; event_payload?: string; is_fork_pull_request?: boolean; created: string; updated: string; stopped?: string; index_in_repo: number; html_url: string };
export type GtActionJob = { id: number; name: string; status?: string; conclusion?: string | null; started_at?: string | null; completed_at?: string | null; html_url?: string; steps?: { name: string; status?: string; conclusion?: string | null; started_at?: string | null; completed_at?: string | null; started?: string | null; stopped?: string | null }[] };
// A workflow of Gitea's, whose id is its file name.
export type GtWorkflow = { id: string; state?: string };
export type GtTeam = { id: number; name: string };
export type GtTimeline = { id?: number; type?: string; body?: string; review_id?: number; removed_assignee?: boolean; created_at?: string; updated_at?: string; old_title?: string; new_title?: string; assignee?: GtUser | null; assignee_team?: { name?: string } | null; ref_action?: string; ref_issue?: { number?: number; pull_request?: unknown; repository?: { full_name?: string } | null } | null };

// A title that marks a pull request a draft: Gitea's default work-in-progress prefixes, WIP: and [WIP].
export const DRAFT_TITLE = /^(?:\s*(?:\[wip\]|wip:))+\s*/i;
const POSITIVE_INT = /^[1-9]\d*$/;
export const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

export function safeSegment(value: string, kind: string): string {
  if (!value || value === '.' || value === '..' || value.includes('/') || /[\0\r\n]/.test(value)) {
    throw new Error(`Invalid ${kind}: ${value}`);
  }
  return encodeURIComponent(value);
}

export function safePath(value: string, kind: string, allowEmpty = false): string {
  const parts = value.split('/').filter((p, i, arr) => !(p === '' && (i === 0 || i === arr.length - 1)));
  if (!parts.length) {
    if (allowEmpty) return '';
    throw new Error(`Invalid ${kind}: ${value}`);
  }
  return parts.map((p) => safeSegment(p, kind)).join('/');
}

export function safeCompareRef(value: string, kind: string): string {
  if (value.includes('...')) throw new Error(`Invalid ${kind}: ${value}`);
  return safePath(value, kind);
}

export function safeTreeRef(value: string, kind: string): string {
  // Validate path segments against traversal while encoding slashes as %2F for /git/trees/{sha}.
  safePath(value, kind);
  return encodeURIComponent(value);
}

// Validates and encodes an owner/repo path into two URL-safe segments.
export function repoPath(repo: string): string {
  const parts = repo.split('/');
  if (parts.length !== 2 || !GITEA_PART.test(parts[0] ?? '') || !GITEA_PART.test(parts[1] ?? '')) {
    throw new Error(`Invalid Gitea/Forgejo repository: ${repo}`);
  }
  return `${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}`;
}

export function positiveId(value: number | string, kind: string): string {
  const s = String(value);
  if (!POSITIVE_INT.test(s)) throw new Error(`Invalid ${kind}: ${s}`);
  return s;
}

export const isConflictStatus = (e: unknown): boolean => {
  const status = (e as { status?: unknown }).status;
  return status === 409 || /\bHTTP 409\b/.test(String((e as { stderr?: unknown; message?: unknown }).stderr ?? (e as { message?: unknown }).message ?? ''));
};

export const isUnsupportedStatus = (e: unknown): boolean => {
  const status = (e as { status?: unknown }).status;
  if (status === 404 || status === 405 || status === 501) return true;
  return /\bHTTP (?:404|405|501)\b/.test(String((e as { stderr?: unknown; message?: unknown }).stderr ?? (e as { message?: unknown }).message ?? ''));
};

export const permOf = (p?: { admin?: boolean; push?: boolean; pull?: boolean }): string | null =>
  p?.admin ? 'ADMIN' : p?.push ? 'WRITE' : p?.pull ? 'READ' : null;

export const isBotLogin = (login: string | null | undefined): boolean =>
  Boolean(login && /\[bot\]$|^gitea-actions$|^forgejo-actions$/i.test(login));

// The API of flavor's host and the login its token variable holds.
export const giteaAccess = (flavor: GiteaFlavor) => (): Access => {
  const token = process.env[giteaVars(flavor).tokenVar];
  return { api: `${giteaBase(flavor).base}/api/v1`, headers: token ? { Authorization: `token ${token}` } : {} };
};

// How both hosts name the right (scope) a token lacks, in a 403 they give before anything else of the request is checked: Gitea
// required=[write:issue], token scope=...; Forgejo required scope(s): [write:issue]
// (https://github.com/go-gitea/gitea/blob/v1.24.0/routers/api/v1/api.go tokenRequiresScopes).
const REQUIRED = /required scope\(s\)(?:, required=|: )\[([^\]]+)\]/;
// The requests refused for a missing right, by the runner that sent them: none is sent again, as the token stays the same.
const refused = new WeakMap<Run, Map<string, Error>>();
// The HTTP client of flavor's API over run. A 403 that names a missing right goes to lackedRights and throws what to do about it, with
// that right.
export const giteaHttp = (run: Run, flavor: GiteaFlavor, options: { etags?: EtagCache } = {}) => {
  const known = refused.get(run) ?? new Map<string, Error>();
  refused.set(run, known);
  return httpClient(run, giteaAccess(flavor), { ...options, around: (call, request) => {
    const before = known.get(request);
    if (before) throw before;
    try { return call(); } catch (e) {
      const { status, message } = e as { status?: unknown; message: string };
      const right = status === 403 ? REQUIRED.exec(message)?.[1] : undefined;
      if (right === undefined) throw e;
      const token = giteaVars(flavor).tokenVar, lacked = lackedRights.get(flavor) ?? { token, rights: new Set<string>() };
      lacked.rights.add(right);
      lackedRights.set(flavor, lacked);
      throw keep(known, request, Object.assign(httpError(403, rightsText(token, [right])), { right }));
    }
  } });
};

// The client over run and the reads several parts share.
export type GiteaApi = ReturnType<typeof giteaApi>;
export const giteaApi = (run: Run, flavor: GiteaFlavor) => {
  const access = giteaAccess(flavor);
  const http = giteaHttp(run, flavor);
  const get = <T,>(path: string): { data: T } => http.read<T>(path);
  const send = <T,>(method: string, path: string, body?: unknown, ok: number[] = []): { data: T } => http.send<T>(method, path, { ok, ...(body === undefined ? {} : { body }) });

  // The first limit entries of a list that wanted takes. It reads no page past the one that fills them.
  const all = <T,>(path: string, limit = Infinity, wanted?: (item: T) => boolean): T[] => {
    const { api } = access();
    const perPage = wanted ? 50 : Math.min(50, limit);
    let url: string | null = `${api}${path}${path.includes('?') ? '&' : '?'}limit=${perPage}&page=1`;
    const out: T[] = [];
    const seen = new Set<string>();
    for (let page = 1; url && out.length < limit && !seen.has(url); page++) {
      seen.add(url);
      const res = http.send<T[]>('GET', url);
      const items = Array.isArray(res.data) ? res.data : [];
      out.push(...(wanted ? items.filter(wanted) : items));
      if (out.length >= limit) break;
      const next = nextLink(res.headers['link'], url, api);
      if (next) { url = next; continue; }
      if (items.length < perPage) break;
      url = `${api}${path}${path.includes('?') ? '&' : '?'}limit=${perPage}&page=${page + 1}`;
    }
    return out.slice(0, limit);
  };

  const unlessNotFound = <T, O>(other: O, read: () => T): T | O => {
    try { return read(); } catch (e) { if (isNotFound(e)) return other; throw e; }
  };
  const unlessUnsupported = <T, O>(other: O, read: () => T): T | O => {
    try { return read(); } catch (e) { if (isUnsupportedStatus(e)) return other; throw e; }
  };

  const getRepo = (repo: string) => get<GtRepo>(`/repos/${repoPath(repo)}`).data;
  const getPr = (repo: string, n: number | string) => get<GtPr>(`/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}`).data;

  // Without the login's own drafts: a review not submitted yet has no time, and only its author sees it.
  const getReviews = (repo: string, n: number | string) => all<GtReview>(`/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/reviews`).filter((r) => r.state.toUpperCase() !== 'PENDING');

  return { flavor, http, get, send, all, unlessNotFound, unlessUnsupported, getRepo, getPr, getReviews };
};
