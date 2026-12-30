// What the parts of the Azure DevOps repository provider share: the REST types, the checked names and ids, and the client with its rate
// limit and the reads of a repository and a pull request.
import { azureConfig, azureSegments } from '@cedarloom/contracts/origins';
import type { Run } from '@cedarloom/contracts/tracker';
import { type EtagCache, httpClient, httpRunner } from '@cedarloom/providers/tracker/http';
import { azureAccess, signedIn } from './access.mts';

export const API_VERSION = '7.1';

export const NIL_GUID = '00000000-0000-0000-0000-000000000000';

const HEX_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
export const POSITIVE_INT = /^[1-9]\d*$/;

export const enc = (s: string) => encodeURIComponent(s);
export const stripRef = (ref?: string) => (ref ?? '').replace(/^refs\/heads\//, '');
export const versionType = (ref: string) => (HEX_SHA.test(ref) ? 'commit' : 'branch');

export type AzureIdentity = { id?: string; displayName?: string; uniqueName?: string; isContainer?: boolean; vote?: number } | null;
export type AzureRepo = { id: string; name: string; defaultBranch?: string; isDisabled?: boolean; isFork?: boolean; project?: { id?: string; name?: string; visibility?: string } };
export type AzureCommit = { commitId: string; comment?: string; treeId?: string; author?: { name?: string; email?: string; date?: string }; committer?: { name?: string; email?: string; date?: string }; parents?: string[] };
export type AzureStatus = { id?: number; state?: string; description?: string; targetUrl?: string; creationDate?: string; updatedDate?: string; iterationId?: number; context?: { name?: string; genre?: string } };
export type AzurePolicyEval = {
  evaluationId?: string;
  status?: string;
  startedDate?: string;
  completedDate?: string;
  context?: { buildId?: number; [key: string]: unknown };
  configuration?: { id?: number; isEnabled?: boolean; isBlocking?: boolean; isDeleted?: boolean; type?: { id?: string; displayName?: string }; settings?: { displayName?: string; [key: string]: unknown } };
};
export type AzureAlert = { alertId: number; severity?: string; title?: string; tools?: { name?: string }[]; logicalLocations?: { fullyQualifiedName?: string; kind?: string }[]; physicalLocations?: { filePath?: string }[] };
export type AzurePolicyConfig = {
  id: number;
  isEnabled?: boolean;
  isBlocking?: boolean;
  isDeleted?: boolean;
  type?: { id?: string; displayName?: string };
  settings?: { scope?: { refName?: string | null; matchKind?: string; repositoryId?: string | null }[]; [key: string]: unknown };
};
export type AzurePr = {
  pullRequestId: number;
  title?: string;
  description?: string;
  status: string;
  isDraft?: boolean;
  mergeStatus?: string;
  creationDate?: string;
  closedDate?: string;
  sourceRefName?: string;
  targetRefName?: string;
  lastMergeSourceCommit?: { commitId?: string };
  lastMergeTargetCommit?: { commitId?: string };
  lastMergeCommit?: { commitId?: string };
  createdBy?: AzureIdentity;
  autoCompleteSetBy?: AzureIdentity;
  reviewers?: AzureIdentity[];
  labels?: { name: string; active?: boolean }[];
  forkSource?: unknown;
  repository?: { id?: string; name?: string; project?: { id?: string; name?: string } };
};
type AzureThreadComment = { id: number; parentCommentId?: number; content?: string; publishedDate?: string; lastUpdatedDate?: string; lastContentUpdatedDate?: string; commentType?: string | number; isDeleted?: boolean; author?: AzureIdentity };
export type AzureThread = {
  id: number;
  status?: string | number;
  isDeleted?: boolean;
  publishedDate?: string;
  properties?: Record<string, { $value?: unknown }>;
  comments?: AzureThreadComment[];
  threadContext?: { filePath?: string; rightFileStart?: { line?: number }; rightFileEnd?: { line?: number }; leftFileStart?: { line?: number } } | null;
  pullRequestThreadContext?: { changeTrackingId?: number } | null;
};
export type AzureBuild = {
  id: number;
  buildNumber?: string;
  status?: string;
  result?: string;
  reason?: string;
  sourceVersion?: string;
  sourceBranch?: string;
  queueTime?: string;
  startTime?: string;
  finishTime?: string;
  lastChangedDate?: string;
  definition?: { id?: number; name?: string; path?: string };
  repository?: { id?: string; name?: string; type?: string };
  triggerInfo?: Record<string, string>;
  _links?: { web?: { href?: string } };
};
export type AzureTimelineRecord = {
  id: string;
  parentId?: string | null;
  type?: string;
  name?: string;
  state?: string;
  result?: string;
  startTime?: string | null;
  finishTime?: string | null;
  log?: { id?: number; url?: string } | null;
  workerName?: string | null;
  issues?: { type?: string; message?: string }[] | null;
};

type Target = { base: string; project: string; gitRepo: string; repoWeb: string; gitApi: string; projectApi: string };

export function targetOf(repo: string): Target {
  if (!repo || /[\p{Cc}\p{Cf}]/u.test(repo)) throw new Error(`Invalid Azure DevOps repository: ${repo}`);
  const parts = repo.split('/');
  if (!azureSegments(parts)) throw new Error(`Invalid Azure DevOps repository: ${repo}`);
  const cfg = azureConfig();
  let base: string;
  let project: string;
  let gitRepo: string;
  if (!cfg.hasOrg) {
    if (parts.length !== 3) throw new Error(`Azure DevOps Services repository must be org/project/repo: ${repo}`);
    base = `${cfg.origin}/${enc(parts[0]!)}`;
    project = parts[1]!;
    gitRepo = parts[2]!;
  } else if (parts.length === 3) {
    if ((cfg.kind === 'services-org' || cfg.kind === 'services-vs') && parts[0]!.toLowerCase() !== cfg.org.toLowerCase()) {
      throw new Error(`Repository organization ${parts[0]} does not match AZURE_DEVOPS_ORG_URL organization ${cfg.org}`);
    }
    base = cfg.baseUrl;
    project = parts[1]!;
    gitRepo = parts[2]!;
  } else {
    base = cfg.baseUrl;
    project = parts[0]!;
    gitRepo = parts[1]!;
  }
  const repoWeb = `${base}/${enc(project)}/_git/${enc(gitRepo)}`;
  const projectApi = `${base}/${enc(project)}/_apis`;
  const gitApi = `${projectApi}/git/repositories/${enc(gitRepo)}`;
  return { base, project, gitRepo, repoWeb, gitApi, projectApi };
}

export function validateId(n: number | string, label = 'id'): number {
  const num = typeof n === 'string' ? (POSITIVE_INT.test(n) ? Number(n) : NaN) : n;
  if (!Number.isSafeInteger(num) || num < 1) throw new Error(`Invalid Azure DevOps ${label}: ${String(n)}`);
  return num;
}

export function validateSha(sha: string): string {
  if (!HEX_SHA.test(sha)) throw new Error(`Invalid commit SHA: ${sha}`);
  return sha;
}

export function safePath(path: string): string {
  const clean = path.replace(/^\/+/, '');
  if (/[\p{Cc}\p{Cf}\\]/u.test(clean)) throw new Error(`Invalid repository path: ${path}`);
  const segs = clean ? clean.split('/') : [];
  if (segs.some((s) => s === '.' || s === '..')) throw new Error(`Invalid repository path: ${path}`);
  return `/${clean}`;
}

export const identityLogin = (id?: AzureIdentity): string | null => id?.uniqueName || id?.id || id?.displayName || null;

export function isSystemComment(c: AzureThreadComment): boolean {
  return c.commentType === 'system' || c.commentType === 'codeChange' || c.commentType === 2 || c.commentType === 3;
}

type RateState = { pausedUntil: number; limit: number; remaining: number; reset: number };
const runStates = new WeakMap<Run, { rate: RateState; etags: EtagCache }>();

function stateFor(run: Run) {
  let s = runStates.get(run);
  if (!s) {
    s = { rate: { pausedUntil: 0, limit: 0, remaining: 0, reset: 0 }, etags: new Map() };
    runStates.set(run, s);
  }
  return s;
}

function recordRateHeaders(state: RateState, headers: Record<string, string>): void {
  const limit = Number(headers['x-ratelimit-limit']);
  if (Number.isFinite(limit) && limit >= 0) state.limit = limit;
  const remaining = Number(headers['x-ratelimit-remaining']);
  if (Number.isFinite(remaining) && remaining >= 0) state.remaining = remaining;
  const reset = Number(headers['x-ratelimit-reset']);
  if (Number.isFinite(reset) && reset > 0) state.reset = reset > 1e12 ? Math.floor(reset / 1000) : Math.floor(reset);
}

// The client and the shared reads, over run. The rate limit and the cached responses are kept per runner.
export type AzureApi = ReturnType<typeof azureApi>;
export const azureApi = (run: Run = httpRunner(), now: () => number = Date.now) => {
  const { rate: rateState, etags } = stateFor(run);
  const repoCache = new Map<string, AzureRepo>();

  const http = httpClient(run, azureAccess, {
    etags,
    now,
    around: signedIn,
    answered: (headers, pausedUntil = 0) => {
      recordRateHeaders(rateState, headers);
      rateState.pausedUntil = Math.max(rateState.pausedUntil, pausedUntil);
    },
  });
  const reqJson = <T,>(method: string, url: string, opts?: { headers?: Record<string, string>; body?: unknown }): T => http.send<T>(method, url, opts).data;
  const reqCachedJson = <T,>(url: string, cached: boolean): T => http.get<T>(url, { cached });
  const reqText = http.text;

  const getRepoMeta = (repo: string): AzureRepo => {
    const t = targetOf(repo);
    const cached = repoCache.get(t.gitApi);
    if (cached) return cached;
    const data = reqJson<AzureRepo>('GET', `${t.gitApi}?api-version=${API_VERSION}`);
    repoCache.set(t.gitApi, data);
    return data;
  };

  const getPr = (repo: string, n: number, cached = false): AzurePr => {
    const t = targetOf(repo);
    return reqCachedJson<AzurePr>(`${t.gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, cached);
  };

  // The id of the account signed in, as the author of its comments has it: a display name is no proof of who wrote one.
  const viewerId = (repo: string) => reqJson<{ authenticatedUser?: { id?: string } }>('GET', `${targetOf(repo).base}/_apis/connectionData`).authenticatedUser?.id;

  const getProjectId = (repo: string, pr?: AzurePr): string => {
    const fromPr = pr?.repository?.project?.id;
    if (fromPr) return fromPr;
    const meta = getRepoMeta(repo);
    if (meta.project?.id) return meta.project.id;
    const t = targetOf(repo);
    const proj = reqJson<{ id: string }>('GET', `${t.base}/_apis/projects/${enc(t.project)}?api-version=${API_VERSION}`);
    return proj.id;
  };

  const rateLimits = () => {
    const current = now();
    const paused = current < rateState.pausedUntil;
    const pauseReset = Math.ceil(rateState.pausedUntil / 1000);
    const entry = {
      limit: rateState.limit,
      remaining: paused ? 0 : rateState.remaining,
      reset: paused ? Math.max(rateState.reset, pauseReset) : rateState.reset,
    };
    return { core: entry, graphql: { ...entry } };
  };

  return { reqJson, reqCachedJson, reqText, getRepoMeta, getPr, viewerId, getProjectId, rateLimits, now };
};
