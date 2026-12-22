// The Azure DevOps repository provider (../contract.mts), for Azure DevOps Services (dev.azure.com) and Azure DevOps Server
// (collection URL in AZURE_DEVOPS_ORG_URL). Keeps its contract against Azure DevOps REST API 7.1 (test/fixtures/azure/repo-*.json).
import { createHash } from 'node:crypto';
import { gitProgram, hookFreeGit } from '../../../core/git.mts';
import { checkStates } from '../../../core/merge.mts';
import { byAgent } from '../../../core/thread.mts';
import type { Post } from '../contract.mts';
import { conditionalGet, httpError, httpRunner, isNotFound, json, text as httpText } from '../http.mts';
import type { AlertKind, Check, CheckState, CiRun, ComparedFile, DefaultBranch, ListedPullRequest, OpenPullRequest, OpenPullRequests, OwnedRepository, Page, PullRequest, PullRequestRef, RepositoryLinks, ReviewComment, RepositoryProvider, Ruleset, Run, RunJob, RunStep, Thread } from '../contract.mts';
import { mayBeNamed, noRules } from '../contract.mts';
import { PER_POLL, type PullEventItem, type PullEventKind, repositoryEvents } from '../repository-events.mts';

const API_VERSION = '7.1';
const POLICY_EVAL_VERSION = '7.1-preview.1';
const GIT_SECURITY_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87';
const NIL_GUID = '00000000-0000-0000-0000-000000000000';
const JOB_LOG_STRIDE = 1_000_000;

const FIRST_SEG = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const SAFE_SEG = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
const HEX_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const POSITIVE_INT = /^[1-9]\d*$/;
const THREAD_REF = /^azure:([^#]+)#([1-9]\d*):([1-9]\d*)$/;

const enc = (s: string) => encodeURIComponent(s);
const stripRef = (ref?: string) => (ref ?? '').replace(/^refs\/heads\//, '');
const versionType = (ref: string) => (HEX_SHA.test(ref) ? 'commit' : 'branch');

type AzureIdentity = { id?: string; displayName?: string; uniqueName?: string; isContainer?: boolean; vote?: number } | null;
type AzureRepo = { id: string; name: string; defaultBranch?: string; isDisabled?: boolean; isFork?: boolean; project?: { id?: string; name?: string } };
type AzureCommit = { commitId: string; comment?: string; treeId?: string; author?: { name?: string; email?: string; date?: string }; committer?: { name?: string; email?: string; date?: string }; parents?: string[] };
type AzureStatus = { id?: number; state?: string; description?: string; targetUrl?: string; creationDate?: string; updatedDate?: string; iterationId?: number; context?: { name?: string; genre?: string } };
type AzurePolicyEval = {
  evaluationId?: string;
  status?: string;
  startedDate?: string;
  completedDate?: string;
  context?: { buildId?: number; [key: string]: unknown };
  configuration?: { id?: number; isEnabled?: boolean; isBlocking?: boolean; isDeleted?: boolean; type?: { id?: string; displayName?: string }; settings?: { displayName?: string; [key: string]: unknown } };
};
type AzureAlert = { alertId: number; severity?: string; title?: string; logicalLocations?: { fullyQualifiedName?: string; kind?: string }[]; physicalLocations?: { filePath?: string }[] };
type AzurePolicyConfig = {
  id: number;
  isEnabled?: boolean;
  isBlocking?: boolean;
  isDeleted?: boolean;
  type?: { id?: string; displayName?: string };
  settings?: { scope?: { refName?: string | null; matchKind?: string; repositoryId?: string | null }[]; [key: string]: unknown };
};
type AzurePr = {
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
type AzureThreadComment = { id: number; parentCommentId?: number; content?: string; publishedDate?: string; lastUpdatedDate?: string; commentType?: string | number; isDeleted?: boolean; author?: AzureIdentity };
type AzureThread = {
  id: number;
  status?: string | number;
  isDeleted?: boolean;
  publishedDate?: string;
  properties?: Record<string, { $value?: unknown }>;
  comments?: AzureThreadComment[];
  threadContext?: { filePath?: string; rightFileStart?: { line?: number }; rightFileEnd?: { line?: number }; leftFileStart?: { line?: number } } | null;
  pullRequestThreadContext?: { changeTrackingId?: number } | null;
};
type AzureBuild = {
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
type AzureTimelineRecord = {
  id: string;
  parentId?: string | null;
  type?: string;
  name?: string;
  state?: string;
  result?: string;
  startTime?: string | null;
  finishTime?: string | null;
  log?: { id?: number; url?: string } | null;
};

type EnvConfig =
  | { kind: 'services-default'; origin: string; host: string; hasOrg: false }
  | { kind: 'services-org'; origin: string; host: string; org: string; baseUrl: string; hasOrg: true }
  | { kind: 'services-vs'; origin: string; host: string; org: string; baseUrl: string; hasOrg: true }
  | { kind: 'server'; origin: string; host: string; hostname: string; baseUrl: string; collectionSegs: string[]; hasOrg: true };

function envConfig(): EnvConfig {
  const raw = process.env['AZURE_DEVOPS_ORG_URL']?.trim().replace(/\/+$/, '');
  if (!raw) return { kind: 'services-default', origin: 'https://dev.azure.com', host: 'dev.azure.com', hasOrg: false };
  const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const rawSegs = parsed.pathname.split('/').filter(Boolean);
  const segs = rawSegs.map((s) => {
    const decoded = decodeSegment(s);
    if (decoded === undefined) throw new Error(`Invalid AZURE_DEVOPS_ORG_URL path encoding: ${s}`);
    return decoded;
  });
  const hostLower = parsed.host.toLowerCase();
  const hostnameLower = parsed.hostname.toLowerCase();
  if (hostnameLower === 'dev.azure.com') {
    if (segs.length === 0) return { kind: 'services-default', origin: parsed.origin, host: hostLower, hasOrg: false };
    const org = segs[0]!;
    return { kind: 'services-org', origin: parsed.origin, host: hostLower, org, baseUrl: `${parsed.origin}/${enc(org)}`, hasOrg: true };
  }
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);
  if (vs?.[1]) {
    const baseUrl = segs.length ? `${parsed.origin}/${segs.map(enc).join('/')}` : parsed.origin;
    return { kind: 'services-vs', origin: parsed.origin, host: hostLower, org: vs[1], baseUrl, hasOrg: true };
  }
  const baseUrl = segs.length ? `${parsed.origin}/${segs.map(enc).join('/')}` : parsed.origin;
  return { kind: 'server', origin: parsed.origin, host: hostLower, hostname: hostnameLower, baseUrl, collectionSegs: segs, hasOrg: true };
}

function validateSegs(parts: string[]): boolean {
  if (parts.length < 2 || parts.length > 3) return false;
  if (!FIRST_SEG.test(parts[0]!)) return false;
  for (let i = 1; i < parts.length; i++) if (!SAFE_SEG.test(parts[i]!)) return false;
  if (/\.git$/i.test(parts.at(-1)!)) return false;
  return true;
}

type Target = { base: string; project: string; gitRepo: string; repoWeb: string; gitApi: string; projectApi: string };

function targetOf(repo: string): Target {
  if (!repo || /[\p{Cc}\p{Cf}]/u.test(repo)) throw new Error(`Invalid Azure DevOps repository: ${repo}`);
  const parts = repo.split('/');
  if (!validateSegs(parts)) throw new Error(`Invalid Azure DevOps repository: ${repo}`);
  const cfg = envConfig();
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

function validateId(n: number | string, label = 'id'): number {
  const num = typeof n === 'string' ? (POSITIVE_INT.test(n) ? Number(n) : NaN) : n;
  if (!Number.isSafeInteger(num) || num < 1) throw new Error(`Invalid Azure DevOps ${label}: ${String(n)}`);
  return num;
}

function validateSha(sha: string): string {
  if (!HEX_SHA.test(sha)) throw new Error(`Invalid commit SHA: ${sha}`);
  return sha;
}

function safePath(path: string): string {
  const clean = path.replace(/^\/+/, '');
  if (/[\p{Cc}\p{Cf}\\]/u.test(clean)) throw new Error(`Invalid repository path: ${path}`);
  const segs = clean ? clean.split('/') : [];
  if (segs.some((s) => s === '.' || s === '..')) throw new Error(`Invalid repository path: ${path}`);
  return `/${clean}`;
}

function encodeJobLogId(buildId: number, logId: number): number {
  if (!Number.isSafeInteger(buildId) || buildId < 1) throw new Error(`Invalid Azure build id: ${buildId}`);
  if (!Number.isSafeInteger(logId) || logId < 0 || logId >= JOB_LOG_STRIDE) throw new Error(`Invalid Azure build log id: ${logId}`);
  const encoded = buildId * JOB_LOG_STRIDE + logId;
  if (!Number.isSafeInteger(encoded)) throw new Error(`Azure build job id exceeds safe integer range: ${buildId}:${logId}`);
  return encoded;
}

function decodeJobLogId(id: number): { buildId: number; logId: number } {
  const valid = validateId(id, 'job id');
  return { buildId: Math.floor(valid / JOB_LOG_STRIDE), logId: valid % JOB_LOG_STRIDE };
}

function stripGitSuffix(name: string): string {
  return name.replace(/\.git$/i, '');
}

function validPair(a: string, b: string): string | undefined {
  const cleanB = stripGitSuffix(b);
  if (!cleanB || !validateSegs([a, cleanB])) return undefined;
  return `${a}/${cleanB}`;
}

function validTriple(a: string, b: string, c: string): string | undefined {
  const cleanC = stripGitSuffix(c);
  if (!cleanC || !validateSegs([a, b, cleanC])) return undefined;
  return `${a}/${b}/${cleanC}`;
}

function matchPrefix(segs: string[], prefix: string[]): string[] | undefined {
  if (segs.length < prefix.length) return undefined;
  for (let i = 0; i < prefix.length; i++) {
    if (segs[i]!.toLowerCase() !== prefix[i]!.toLowerCase()) return undefined;
  }
  return segs.slice(prefix.length);
}

function parseSshServices(path: string, cfg: EnvConfig): string | undefined {
  const segs = path.replace(/^\/+/, '').split('/').filter(Boolean).map(decodeSegment);
  if (segs.some((s) => s === undefined)) return undefined;
  const parts = segs as string[];
  if (parts.length !== 4 || parts[0]!.toLowerCase() !== 'v3') return undefined;
  const [, org, project, repo] = parts;
  if (cfg.kind === 'services-default') return validTriple(org!, project!, repo!);
  if ((cfg.kind === 'services-org' || cfg.kind === 'services-vs') && org!.toLowerCase() === cfg.org.toLowerCase()) {
    return validPair(project!, repo!);
  }
  return undefined;
}

function parseSshServer(host: string, path: string, cfg: EnvConfig): string | undefined {
  if (cfg.kind !== 'server' || host.toLowerCase() !== cfg.hostname) return undefined;
  const raw = path.replace(/^\/+/, '').split('/').filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === undefined)) return undefined;
  const rest = matchPrefix(raw as string[], cfg.collectionSegs);
  if (!rest || rest.length !== 3 || rest[1]!.toLowerCase() !== '_git') return undefined;
  return validPair(rest[0]!, rest[2]!);
}

function decodeSegment(s: string): string | undefined {
  try { return decodeURIComponent(s); } catch { return undefined; }
}

// Extracts the post-org/post-collection path segments for an HTTP(S) Azure DevOps URL, plus the org when on services-default.
function matchHttpPrefix(u: URL, cfg: EnvConfig): { org?: string; rest: string[] } | undefined {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  const raw = u.pathname.split('/').filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === undefined)) return undefined;
  const segs = raw as string[];
  const hostnameLower = u.hostname.toLowerCase();
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);

  if (cfg.kind === 'services-default') {
    if (hostnameLower === 'dev.azure.com' && segs.length >= 2) {
      return { org: segs[0]!, rest: segs.slice(1) };
    }
    if (vs?.[1]) {
      const rest = segs[0]?.toLowerCase() === 'defaultcollection' ? segs.slice(1) : segs;
      return { org: vs[1], rest };
    }
    return undefined;
  }
  if (cfg.kind === 'services-org' || cfg.kind === 'services-vs') {
    if (hostnameLower === 'dev.azure.com' && segs[0]?.toLowerCase() === cfg.org.toLowerCase()) {
      return { rest: segs.slice(1) };
    }
    if (vs?.[1]?.toLowerCase() === cfg.org.toLowerCase()) {
      const rest = segs[0]?.toLowerCase() === 'defaultcollection' ? segs.slice(1) : segs;
      return { rest };
    }
    return undefined;
  }
  // Azure DevOps Server: match host (with port if specified) and full collection path.
  if (u.host.toLowerCase() !== cfg.host) return undefined;
  const rest = matchPrefix(segs, cfg.collectionSegs);
  return rest ? { rest } : undefined;
}

export const azureLinks: RepositoryLinks = {
  webUrl: (repo, page: Page) => {
    const t = targetOf(repo);
    switch (page.kind) {
      case 'issue': return `${t.base}/${enc(t.project)}/_workitems/edit/${validateId(page.number, 'work item')}`;
      case 'pullRequest': return `${t.repoWeb}/pullrequest/${validateId(page.number, 'pull request')}`;
      case 'run': return `${t.base}/${enc(t.project)}/_build/results?buildId=${validateId(page.number, 'build')}`;
      case 'commit':
      case 'checks': return `${t.repoWeb}/commit/${enc(validateSha(page.sha))}`;
      case 'alert': return `${t.repoWeb}/alerts/${validateId(page.number, 'alert')}`;
    }
  },

  cloneUrl: (repo) => targetOf(repo).repoWeb,
  origin: () => envConfig().origin,

  closingLine: (_repo, n) => `Fixes #${validateId(n, 'work item')}`,

  parseRepository: (url) => {
    const trimmed = url.trim();
    if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return undefined;
    let cfg: EnvConfig;
    try { cfg = envConfig(); } catch { return undefined; }

    // SCP-style SSH: git@ssh.dev.azure.com:v3/org/project/repo or git@host:collection/project/_git/repo
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(trimmed);
    if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      const [, host = '', path = ''] = scp;
      if (host.toLowerCase() === 'ssh.dev.azure.com') return parseSshServices(path, cfg);
      return parseSshServer(host, path, cfg);
    }

    let u: URL;
    try { u = new URL(trimmed); } catch { return undefined; }

    if (u.protocol === 'ssh:') {
      if (u.hostname.toLowerCase() === 'ssh.dev.azure.com') return parseSshServices(u.pathname, cfg);
      return parseSshServer(u.hostname, u.pathname, cfg);
    }

    const matched = matchHttpPrefix(u, cfg);
    if (!matched) return undefined;
    const { org, rest } = matched;
    // Standard form: /{project}/_git/{repo}
    if (rest.length === 3 && rest[1]!.toLowerCase() === '_git') {
      return org !== undefined ? validTriple(org, rest[0]!, rest[2]!) : validPair(rest[0]!, rest[2]!);
    }
    // Short form when repo name equals project name: /_git/{project}
    if (rest.length === 2 && rest[0]!.toLowerCase() === '_git') {
      return org !== undefined ? validTriple(org, rest[1]!, rest[1]!) : validPair(rest[1]!, rest[1]!);
    }
    return undefined;
  },

  parseWebUrl: (url) => {
    const trimmed = url.trim();
    if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return undefined;
    let cfg: EnvConfig;
    let u: URL;
    try {
      cfg = envConfig();
      u = new URL(trimmed);
    } catch { return undefined; }

    const matched = matchHttpPrefix(u, cfg);
    if (!matched) return undefined;
    const { org, rest } = matched;

    // Pull request: /{project}/_git/{repo}/pullrequest/{n}[/...]
    if (rest.length >= 5 && rest[1]!.toLowerCase() === '_git' && rest[3]!.toLowerCase() === 'pullrequest' && POSITIVE_INT.test(rest[4]!)) {
      const repo = org !== undefined ? validTriple(org, rest[0]!, rest[2]!) : validPair(rest[0]!, rest[2]!);
      const n = Number(rest[4]);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'pullRequest', number: n };
      return undefined;
    }

    // Work item (issue): /{project}/_workitems/edit/{n}
    if (rest.length === 4 && rest[1]!.toLowerCase() === '_workitems' && rest[2]!.toLowerCase() === 'edit' && POSITIVE_INT.test(rest[3]!)) {
      const project = rest[0]!;
      const repo = org !== undefined ? validPair(org, project) : (FIRST_SEG.test(project) ? project : undefined);
      const n = Number(rest[3]);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'issue', number: n };
      return undefined;
    }

    // Build run: /{project}/_build/results?buildId={n}
    if (rest.length === 3 && rest[1]!.toLowerCase() === '_build' && rest[2]!.toLowerCase() === 'results') {
      const buildIdStr = u.searchParams.get('buildId') ?? '';
      if (!POSITIVE_INT.test(buildIdStr)) return undefined;
      const project = rest[0]!;
      const repo = org !== undefined ? validPair(org, project) : (FIRST_SEG.test(project) ? project : undefined);
      const n = Number(buildIdStr);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'run', number: n };
      return undefined;
    }

    return undefined;
  },
};

type RateState = { pausedUntil: number; limit: number; remaining: number; reset: number };
const defaultRateState: RateState = { pausedUntil: 0, limit: 0, remaining: 0, reset: 0 };
const runRateStates = new WeakMap<Run, RateState>();
const defaultEtagCache = new Map<string, { etag: string; body: string }>();
const runEtagCaches = new WeakMap<Run, Map<string, { etag: string; body: string }>>();

function rateStateFor(customRun?: Run): RateState {
  if (!customRun) return defaultRateState;
  let s = runRateStates.get(customRun);
  if (!s) {
    s = { pausedUntil: 0, limit: 0, remaining: 0, reset: 0 };
    runRateStates.set(customRun, s);
  }
  return s;
}

function etagCacheFor(customRun?: Run): Map<string, { etag: string; body: string }> {
  if (!customRun) return defaultEtagCache;
  let c = runEtagCaches.get(customRun);
  if (!c) {
    c = new Map();
    runEtagCaches.set(customRun, c);
  }
  return c;
}

function parseRetryAfterMs(header: string | undefined, nowMs: number): number {
  const raw = header?.trim();
  if (!raw) return 60_000;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) return Math.max(0, parsedDate - nowMs);
  return 60_000;
}

function recordRateHeaders(state: RateState, headers: Record<string, string>): void {
  const limit = Number(headers['x-ratelimit-limit']);
  if (Number.isFinite(limit) && limit >= 0) state.limit = limit;
  const remaining = Number(headers['x-ratelimit-remaining']);
  if (Number.isFinite(remaining) && remaining >= 0) state.remaining = remaining;
  const reset = Number(headers['x-ratelimit-reset']);
  if (Number.isFinite(reset) && reset > 0) state.reset = reset > 1e12 ? Math.floor(reset / 1000) : Math.floor(reset);
}

const identityLogin = (id?: AzureIdentity): string | null => id?.uniqueName || id?.id || id?.displayName || null;

// A pull request's system thread as the events of kind: "published the pull request" (a draft made ready), "added X as a reviewer" and a
// vote update (CodeReviewThreadType VoteUpdate, its CodeReviewVoteResult 10 or 5 approving, -5 or -10 asking for changes).
const threadEvents = (pr: AzurePr, thread: AzureThread, event: PullEventKind, url: string): PullEventItem[] => {
  const first = thread.comments?.[0];
  if (thread.isDeleted || !first || !isSystemComment(first) || !first.publishedDate) return [];
  const item = { number: pr.pullRequestId, title: pr.title ?? '', url, base: stripRef(pr.targetRefName), labels: (pr.labels ?? []).filter((l) => l.active !== false).map((l) => l.name), at: first.publishedDate };
  const text = first.content ?? '';
  switch (event) {
    case 'pr.ready': return /\bpublished the pull request\b/i.test(text) ? [{ ...item, key: `ready:${pr.pullRequestId}:${thread.id}`, reviewer: null, state: null }] : [];
    case 'pr.review-requested': {
      const name = /\badded (.+?) as (?:an? )?(?:required |optional )?reviewers?\b/i.exec(text)?.[1];
      const who = (pr.reviewers ?? []).find((r) => r?.displayName === name);
      return name ? [{ ...item, key: `review-requested:${pr.pullRequestId}:${thread.id}`, reviewer: identityLogin(who) ?? name, state: null }] : [];
    }
    default: {
      if (thread.properties?.['CodeReviewThreadType']?.$value !== 'VoteUpdate') return [];
      const vote = Number(thread.properties['CodeReviewVoteResult']?.$value);
      const state = vote > 0 ? 'approved' : vote < 0 ? 'changes-requested' : null;
      return state ? [{ ...item, key: `review:${pr.pullRequestId}:${thread.id}`, reviewer: identityLogin(first.author), state }] : [];
    }
  }
};

// The policy of the automatically included reviewers, and the alert type of Advanced Security each AlertKind is read as.
const REVIEWERS_POLICY = 'fd2167ab-b0be-447a-8ec8-39368250530e';
const ALERT_TYPES: Record<AlertKind, string> = { dependabot: 'dependency', 'code-scanning': 'code', 'secret-scanning': 'secret' };
const ALERT_SEVERITIES = new Set(['low', 'medium', 'high', 'critical']);
// A path filter of the reviewers policy (/dir/, /dir/file, *.cs: a * runs across folders) as the fnmatch patterns of a required reviewer.
// A ! filter leaves paths out, which it cannot say, and addedFilesOnly narrows the files: a reviewer may be asked once too often.
const fnmatchOf = (filter: string): string[] => {
  const p = filter.replace(/^\//, '').replace(/\*+/g, '**');
  return p.endsWith('/') ? [`${p}**`] : [p, `${p}/**`];
};

const POLICY_RULE_TYPES: Record<string, string> = {
  'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd': 'pull_request',
  '0609b952-1397-4640-95ec-e00a01b2c241': 'required_status_checks',
  'c6a1889d-b943-4856-b76f-9e46bb6b0df2': 'pull_request',
  '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e': 'work_item_linking',
  'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab': 'merge_strategy',
  'fd2167ab-b0be-447a-8ec8-39368250530e': 'pull_request',
  'cbdc66da-9728-4af8-aada-9a5a32e4a226': 'required_status_checks',
};

function mapPolicyRuleType(cfg: AzurePolicyConfig): string {
  const id = cfg.type?.id?.toLowerCase() ?? '';
  if (Object.hasOwn(POLICY_RULE_TYPES, id)) return POLICY_RULE_TYPES[id]!;
  return (cfg.type?.displayName ?? (id || 'policy')).toLowerCase().replace(/\s+/g, '_');
}

function mapStatusToCheck(s: AzureStatus): Check {
  const state = (s.state ?? '').toLowerCase();
  const genre = s.context?.genre?.trim() ?? '';
  const ctxName = s.context?.name?.trim() || s.description?.trim() || 'status';
  const name = genre ? `${genre}/${ctxName}` : ctxName;
  const pending = state === 'pending' || state === 'notset';
  let conclusion: string | null = null;
  if (!pending) {
    if (state === 'succeeded') conclusion = 'SUCCESS';
    else if (state === 'failed') conclusion = 'FAILURE';
    else if (state === 'error') conclusion = 'ERROR';
    else if (state === 'notapplicable') conclusion = 'NEUTRAL';
    else conclusion = 'FAILURE';
  }
  return {
    name,
    workflow: null,
    state: pending ? 'pending' : 'completed',
    conclusion,
    runId: null,
    startedAt: s.creationDate ?? '',
    completedAt: pending ? '' : (s.updatedDate ?? s.creationDate ?? ''),
    url: s.targetUrl ?? '',
    by: null,
  };
}

// A policy's name as its checks carry it.
function policyName(cfg: { id?: number; type?: { displayName?: string }; settings?: { [key: string]: unknown } }): string {
  const displayName = cfg.settings?.['displayName'];
  return (typeof displayName === 'string' && displayName.trim()) || cfg.type?.displayName || `policy:${cfg.id ?? 'unknown'}`;
}

function mapPolicyEvalToCheck(e: AzurePolicyEval, prUrl: string): Check | null {
  if (e.configuration?.isEnabled === false || e.configuration?.isDeleted === true) return null;
  const st = (e.status ?? '').toLowerCase();
  if (st === 'notapplicable') return null;
  const blocking = e.configuration?.isBlocking !== false;
  const pending = st === 'queued' || st === 'running';
  let conclusion: string | null = null;
  if (!pending) {
    if (st === 'approved') conclusion = 'SUCCESS';
    else if (st === 'rejected' || st === 'broken') conclusion = blocking ? 'FAILURE' : 'NEUTRAL';
    else conclusion = blocking ? 'FAILURE' : 'NEUTRAL';
  }
  const name = e.configuration ? policyName(e.configuration) : `policy:${e.evaluationId ?? 'unknown'}`;
  const rawBuildId = e.context?.buildId;
  const runId = typeof rawBuildId === 'number' && Number.isSafeInteger(rawBuildId) && rawBuildId > 0 ? rawBuildId : null;
  return {
    name,
    workflow: runId !== null ? name : '',
    state: pending ? 'pending' : 'completed',
    conclusion,
    runId,
    startedAt: e.startedDate ?? '',
    completedAt: pending ? '' : (e.completedDate ?? ''),
    url: prUrl,
    by: null,
  };
}

function checksBlocking(checks: Check[]): boolean {
  return checkStates(checks).some((c) => c.state !== 'green');
}

function summarizeChecks(checks: Check[]): CheckState {
  const states = checkStates(checks);
  if (!states.length) return null;
  if (states.some((c) => c.state === 'red')) return 'FAILURE';
  if (states.some((c) => c.state === 'pending')) return 'PENDING';
  return 'SUCCESS';
}

function mapMergeState(pr: AzurePr): { mergeable: string; mergeStateStatus: string } {
  const ms = (pr.mergeStatus ?? '').toLowerCase();
  const mergeable = ms === 'conflicts' ? 'CONFLICTING' : ms === 'succeeded' ? 'MERGEABLE' : 'UNKNOWN';
  if (pr.isDraft) return { mergeable, mergeStateStatus: 'DRAFT' };
  if (ms === 'conflicts') return { mergeable, mergeStateStatus: 'DIRTY' };
  if (ms === 'failure' || ms === 'rejectedbypolicy') return { mergeable, mergeStateStatus: 'BLOCKED' };
  if (mapReviewDecision(pr) === 'CHANGES_REQUESTED') return { mergeable, mergeStateStatus: 'BLOCKED' };
  if (ms === 'succeeded') return { mergeable, mergeStateStatus: 'CLEAN' };
  return { mergeable, mergeStateStatus: 'UNKNOWN' };
}

function mapReviewDecision(pr: AzurePr): string {
  const reviewers = (pr.reviewers ?? []).filter((r): r is NonNullable<AzureIdentity> => r !== null && !r.isContainer);
  if (reviewers.some((r) => (r.vote ?? 0) <= -5)) return 'CHANGES_REQUESTED';
  if (reviewers.some((r) => (r.vote ?? 0) >= 5)) return 'APPROVED';
  return '';
}

function mapBuildStatus(status?: string): string {
  const s = (status ?? '').toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'inprogress' || s === 'cancelling') return 'in_progress';
  return 'queued';
}

function mapBuildResult(result?: string): string | null {
  const r = (result ?? '').toLowerCase();
  if (!r || r === 'none') return null;
  if (r === 'succeeded' || r === 'partiallysucceeded' || r === 'succeededwithissues') return 'success';
  if (r === 'failed') return 'failure';
  if (r === 'canceled' || r === 'cancelled' || r === 'abandoned') return 'cancelled';
  if (r === 'skipped') return 'skipped';
  return r;
}

function mapBuildReason(reason?: string): string {
  const r = (reason ?? '').toLowerCase();
  if (r === 'pullrequest') return 'pull_request';
  if (r === 'individualci' || r === 'batchedci') return 'push';
  if (r === 'schedule' || r === 'scheduleforced') return 'schedule';
  if (r === 'manual') return 'workflow_dispatch';
  return r || 'push';
}

function mapChangeStatus(changeType?: string): string {
  const ct = (changeType ?? '').toLowerCase().split(',')[0]?.trim() ?? '';
  if (ct === 'add') return 'added';
  if (ct === 'delete') return 'removed';
  if (ct === 'edit') return 'modified';
  if (ct === 'rename') return 'renamed';
  return 'changed';
}

const RESOLVED_THREAD_STATUSES = new Set(['fixed', 'closed', 'wontfix', 'bydesign', '2', '3', '4', '5']);

function isResolvedThread(status?: string | number): boolean {
  if (status === undefined || status === null) return false;
  return RESOLVED_THREAD_STATUSES.has(String(status).toLowerCase());
}

function isSystemComment(c: AzureThreadComment): boolean {
  return c.commentType === 'system' || c.commentType === 'codeChange' || c.commentType === 2 || c.commentType === 3;
}

function originFromCwd(): string {
  const git = gitProgram();
  if (!git) throw new Error('git not found on PATH');
  const remote = hookFreeGit(process.cwd(), git)('remote', 'get-url', 'origin').trim();
  const parsed = azureLinks.parseRepository(remote);
  if (!parsed) throw new Error('origin remote does not name an Azure DevOps repository');
  return parsed;
}

export const azureRepository = (customRun?: Run, now: () => number = Date.now): RepositoryProvider => {
  const run = customRun ?? httpRunner();
  const rateState = rateStateFor(customRun);
  const etagCache = etagCacheFor(customRun);
  const repoCache = new Map<string, AzureRepo>();

  const authHeaders = (): Record<string, string> => {
    const pat = process.env['AZURE_DEVOPS_EXT_PAT'];
    return pat ? { Authorization: `Basic ${Buffer.from(`:${pat}`).toString('base64')}` } : {};
  };

  const guardRate = () => {
    const current = now();
    if (current < rateState.pausedUntil) {
      const waitSec = Math.ceil((rateState.pausedUntil - current) / 1000);
      throw httpError(429, `Azure DevOps rate limit active (Retry-After: ${waitSec}s)`);
    }
  };

  const handleHttpError = (e: unknown): never => {
    const err = e as { status?: unknown; headers?: Record<string, string> };
    if (err.status === 429) {
      const headers = err.headers ?? {};
      recordRateHeaders(rateState, headers);
      const current = now();
      const waitMs = parseRetryAfterMs(headers['retry-after'], current);
      rateState.pausedUntil = Math.max(rateState.pausedUntil, current + waitMs);
      const waitSec = Math.ceil(waitMs / 1000);
      throw httpError(429, `Azure DevOps rate limited (Retry-After: ${waitSec}s)`, headers);
    }
    throw e;
  };

  const reqJson = <T,>(method: string, url: string, opts: { headers?: Record<string, string>; body?: unknown; ok?: number[] } = {}): T => {
    guardRate();
    try {
      const res = json<T>(run, method, url, { ...opts, headers: { ...authHeaders(), ...opts.headers } });
      recordRateHeaders(rateState, res.headers);
      return res.data;
    } catch (e) {
      return handleHttpError(e);
    }
  };

  const reqCachedJson = <T,>(url: string, cached: boolean): T => {
    if (!cached) return reqJson<T>('GET', url);
    guardRate();
    try {
      const res = conditionalGet(run, url, { Accept: 'application/json', ...authHeaders() }, etagCache);
      recordRateHeaders(rateState, res.headers);
      return JSON.parse(res.body) as T;
    } catch (e) {
      return handleHttpError(e);
    }
  };

  // Every entry of a commit's tree, its path without the leading slash.
  const treeOf = (repo: string, sha: string): { path: string; sha: string; type: string; mode: string }[] => {
    const t = targetOf(repo);
    const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
    if (!c.treeId) return [];
    const tree = reqJson<{ treeEntries?: { relativePath?: string; objectId?: string; mode?: string; gitObjectType?: string }[] }>(
      'GET',
      `${t.gitApi}/trees/${enc(c.treeId)}?recursive=true&api-version=${API_VERSION}`,
    );
    return (tree.treeEntries ?? []).flatMap((e) => (e.relativePath && e.objectId ? [{ path: e.relativePath.replace(/^\/+/, ''), sha: e.objectId, type: e.gitObjectType ?? '', mode: e.mode ?? '' }] : []));
  };

  const reqText = (url: string, headers: Record<string, string> = {}): string => {
    guardRate();
    try {
      const res = httpText(run, 'GET', url, { headers: { ...authHeaders(), ...headers } });
      recordRateHeaders(rateState, res.headers);
      return res.body;
    } catch (e) {
      return handleHttpError(e);
    }
  };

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

  const getProjectId = (repo: string, pr?: AzurePr): string => {
    const fromPr = pr?.repository?.project?.id;
    if (fromPr) return fromPr;
    const meta = getRepoMeta(repo);
    if (meta.project?.id) return meta.project.id;
    const t = targetOf(repo);
    const proj = reqJson<{ id: string }>('GET', `${t.base}/_apis/projects/${enc(t.project)}?api-version=${API_VERSION}`);
    return proj.id;
  };

  const getPrFiles = (repo: string, n: number): { paths: string[]; count: number } => {
    const t = targetOf(repo);
    const id = validateId(n, 'pull request');
    const iters = reqJson<{ value?: { id: number }[] }>('GET', `${t.gitApi}/pullrequests/${id}/iterations?api-version=${API_VERSION}`);
    const latest = (iters.value ?? []).reduce((max, it) => (it.id > max ? it.id : max), 0);
    if (!latest) return { paths: [], count: 0 };
    const seen = new Set<string>();
    const paths: string[] = [];
    let skip = 0;
    let top = 100;
    let totalChanges = 0;
    for (;;) {
      const page = reqJson<{ changeEntries?: { item?: { path?: string; isFolder?: boolean; gitObjectType?: string }; originalPath?: string }[]; nextTop?: number; nextSkip?: number }>(
        'GET',
        `${t.gitApi}/pullrequests/${id}/iterations/${latest}/changes?$top=${top}&$skip=${skip}&api-version=${API_VERSION}`,
      );
      const entries = page.changeEntries ?? [];
      for (const entry of entries) {
        if (entry.item?.isFolder || entry.item?.gitObjectType === 'tree') continue;
        totalChanges += 1;
        const p = (entry.item?.path ?? '').replace(/^\/+/, '');
        if (p && !seen.has(p)) { seen.add(p); paths.push(p); }
        const orig = (entry.originalPath ?? '').replace(/^\/+/, '');
        if (orig && !seen.has(orig)) { seen.add(orig); paths.push(orig); }
      }
      if (!page.nextSkip || page.nextSkip <= skip || entries.length === 0) break;
      skip = page.nextSkip;
      top = page.nextTop && page.nextTop > 0 ? page.nextTop : 100;
    }
    return { paths, count: totalChanges };
  };

  const labelsOfPr = (repo: string, pr: AzurePr): { name: string }[] => {
    if (Array.isArray(pr.labels)) return pr.labels.filter((l) => l.active !== false).map((l) => ({ name: l.name }));
    const t = targetOf(repo);
    const res = reqJson<{ value?: { name: string; active?: boolean }[] }>(
      'GET',
      `${t.gitApi}/pullrequests/${pr.pullRequestId}/labels?api-version=${API_VERSION}`,
    );
    return (res.value ?? []).filter((l) => l.active !== false).map((l) => ({ name: l.name }));
  };

  const prChecksFor = (repo: string, pr: AzurePr): Check[] => {
    const t = targetOf(repo);
    const id = pr.pullRequestId;
    const prUrl = azureLinks.webUrl(repo, { kind: 'pullRequest', number: id });
    const statusRes = reqJson<{ value?: AzureStatus[] }>('GET', `${t.gitApi}/pullrequests/${id}/statuses?api-version=${API_VERSION}`);
    const allStatuses = statusRes.value ?? [];
    const maxIter = allStatuses.reduce((m, s) => (typeof s.iterationId === 'number' && s.iterationId > m ? s.iterationId : m), 0);
    const currentStatuses = allStatuses.filter((s) => s.iterationId == null || s.iterationId === maxIter);
    const checks: Check[] = currentStatuses.map(mapStatusToCheck);

    const projectId = getProjectId(repo, pr);
    const artifactId = `vstfs:///CodeReview/CodeReviewId/${projectId}/${id}`;
    let evals: AzurePolicyEval[] = [];
    try {
      const evalRes = reqJson<{ value?: AzurePolicyEval[] }>(
        'GET',
        `${t.projectApi}/policy/evaluations?artifactId=${enc(artifactId)}&api-version=${POLICY_EVAL_VERSION}`,
      );
      evals = evalRes.value ?? [];
    } catch (e) {
      // Fail closed on HTTP 403 and other errors; only ignore 404.
      if (!isNotFound(e)) throw e;
    }
    for (const ev of evals) {
      const check = mapPolicyEvalToCheck(ev, prUrl);
      if (check) checks.push(check);
    }
    return checks.slice(0, 100);
  };

  const toOpenPr = (repo: string, pr: AzurePr): OpenPullRequest => {
    const baseState = mapMergeState(pr);
    const checks = prChecksFor(repo, pr);
    const mergeStateStatus = baseState.mergeStateStatus === 'CLEAN' && checksBlocking(checks) ? 'BLOCKED' : baseState.mergeStateStatus;
    const authorLogin = identityLogin(pr.createdBy);
    return {
      number: pr.pullRequestId,
      url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId }),
      title: pr.title ?? '',
      headRefName: stripRef(pr.sourceRefName),
      headRefOid: pr.lastMergeSourceCommit?.commitId ?? '',
      baseRefName: stripRef(pr.targetRefName),
      isDraft: Boolean(pr.isDraft),
      isCrossRepository: Boolean(pr.forkSource),
      labels: labelsOfPr(repo, pr),
      mergeable: baseState.mergeable,
      mergeStateStatus,
      checks,
      createdAt: pr.creationDate ?? '',
      updatedAt: pr.closedDate ?? pr.creationDate ?? '',
      reviewDecision: mapReviewDecision(pr),
      author: authorLogin ? { login: authorLogin } : null,
    };
  };

  const buildHeadRepo = (repo: string, b: AzureBuild): string | null => {
    const t = targetOf(repo);
    if (!b.repository) return null;
    if (b.repository.type && b.repository.type.toLowerCase() !== 'tfsgit') return '';
    if (b.repository.id) {
      const meta = getRepoMeta(repo);
      if (b.repository.id.toLowerCase() === meta.id.toLowerCase()) return repo;
      return '';
    }
    if (!b.repository.name) return null;
    return b.repository.name.toLowerCase() === t.gitRepo.toLowerCase() ? repo : repo.replace(/[^/]+$/, b.repository.name);
  };

  const toCiRun = (repo: string, b: AzureBuild): CiRun => {
    const status = mapBuildStatus(b.status);
    const conclusion = status === 'completed' ? mapBuildResult(b.result) : null;
    const headRepository = buildHeadRepo(repo, b);
    return {
      id: b.id,
      name: b.definition?.name ?? b.buildNumber ?? String(b.id),
      path: b.definition?.path ?? 'azure-pipelines.yml',
      workflowId: b.definition?.id ?? 0,
      event: mapBuildReason(b.reason),
      status,
      conclusion,
      attempt: 1,
      headSha: b.triggerInfo?.['pr.sourceSha'] || b.sourceVersion || '',
      headRepository,
      createdAt: b.queueTime ?? b.startTime ?? '',
      updatedAt: b.lastChangedDate ?? b.finishTime ?? b.startTime ?? b.queueTime ?? '',
      url: b['_links']?.web?.href ?? azureLinks.webUrl(repo, { kind: 'run', number: b.id }),
    };
  };

  // The enabled blocking policies whose scope covers branch.
  const branchPolicies = (repo: string, branch: string): AzurePolicyConfig[] => {
    const fullRef = `refs/heads/${branch}`;
    return getPolicyConfigs(repo).filter((cfg) => {
      if (cfg.isEnabled === false || cfg.isDeleted || cfg.isBlocking === false) return false;
      const scopes = cfg.settings?.scope ?? [];
      return scopes.length === 0 || scopes.some((s) => {
        if (!s.refName) return true;
        if ((s.matchKind ?? '').toLowerCase() === 'prefix') return fullRef.startsWith(s.refName);
        return s.refName === fullRef;
      });
    });
  };

  const getPolicyConfigs = (repo: string): AzurePolicyConfig[] => {
    const t = targetOf(repo);
    const meta = getRepoMeta(repo);
    const res = reqJson<{ value?: AzurePolicyConfig[] }>('GET', `${t.projectApi}/policy/configurations?api-version=${API_VERSION}`);
    return (res.value ?? []).filter((cfg) => {
      const scopes = cfg.settings?.scope ?? [];
      return scopes.length === 0 || scopes.some((s) => !s.repositoryId || s.repositoryId.toLowerCase() === meta.id.toLowerCase());
    });
  };

  const listProjectTeamMembers = (repo: string): { login: string; id: string; isTeamAdmin: boolean }[] => {
    const t = targetOf(repo);
    const teamsRes = reqJson<{ value?: { id: string; name: string }[] }>('GET', `${t.base}/_apis/projects/${enc(t.project)}/teams?api-version=${API_VERSION}`);
    const out: { login: string; id: string; isTeamAdmin: boolean }[] = [];
    for (const team of teamsRes.value ?? []) {
      const memRes = reqJson<{ value?: { identity?: AzureIdentity; isTeamAdmin?: boolean }[] }>(
        'GET',
        `${t.base}/_apis/projects/${enc(t.project)}/teams/${enc(team.id)}/members?api-version=${API_VERSION}`,
      );
      for (const m of memRes.value ?? []) {
        const login = identityLogin(m.identity);
        if (login) out.push({ login, id: m.identity?.id ?? login, isTeamAdmin: Boolean(m.isTeamAdmin) });
      }
    }
    return out;
  };

  const hasGitPermission = (repo: string, bit: number): boolean => {
    const t = targetOf(repo);
    const meta = getRepoMeta(repo);
    const projectId = getProjectId(repo);
    const token = `repoV2/${projectId}/${meta.id}`;
    try {
      const res = reqJson<{ value?: boolean[] }>(
        'GET',
        `${t.base}/_apis/permissions/${GIT_SECURITY_NAMESPACE}/${bit}?tokens=${enc(token)}&api-version=${API_VERSION}`,
      );
      return Boolean(res.value?.[0]);
    } catch (e) {
      if (isNotFound(e)) return false;
      throw e;
    }
  };

  // The comments of pull request n's threads, apart from system ones: those of threads on a file (onFile), else of general threads.
  const threadPosts = (repo: string, n: number, cached: boolean, onFile: boolean): ReviewComment[] => {
    const t = targetOf(repo);
    const id = validateId(n, 'pull request');
    const res = reqCachedJson<{ value?: AzureThread[] }>(`${t.gitApi}/pullrequests/${id}/threads?api-version=${API_VERSION}`, cached);
    const posts: ReviewComment[] = [];
    for (const th of res.value ?? []) {
      if (th.isDeleted || Boolean(th.threadContext?.filePath) !== onFile) continue;
      const url = `${t.repoWeb}/pullrequest/${id}?_a=overview&discussionId=${th.id}`;
      for (const c of th.comments ?? []) {
        if (c.isDeleted || isSystemComment(c)) continue;
        // A thread names no commit, so its comments count for no thread outcome.
        const author = identityLogin(c.author);
        posts.push({ author, association: 'NONE', body: c.content ?? '', at: c.publishedDate ?? th.publishedDate ?? '', url, thread: String(th.id), bot: Boolean(c.author?.isContainer) || (author !== null && /\[bot\]$/i.test(author)), path: th.threadContext?.filePath?.replace(/^\/+/, '') ?? null, line: th.threadContext?.rightFileEnd?.line ?? th.threadContext?.rightFileStart?.line ?? th.threadContext?.leftFileStart?.line ?? null, commit: null });
      }
    }
    return posts.sort((a, b) => a.at.localeCompare(b.at));
  };
  const provider: RepositoryProvider = {
    ...azureLinks,

    login: () => {
      const cfg = envConfig();
      if (cfg.hasOrg) {
        const data = reqJson<{ authenticatedUser?: { id?: string; providerDisplayName?: string; properties?: { Account?: { $value?: string } } } }>(
          'GET',
          `${cfg.baseUrl}/_apis/connectionData`,
        );
        const u = data.authenticatedUser;
        const name = u?.properties?.Account?.$value || u?.providerDisplayName || u?.id || '';
        if (!name) throw new Error('Azure DevOps connectionData returned no authenticated user');
        return name;
      }
      const profile = reqJson<{ emailAddress?: string; publicAlias?: string; id?: string }>(
        'GET',
        `https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=${API_VERSION}`,
      );
      const name = profile.emailAddress || profile.publicAlias || profile.id || '';
      if (!name) throw new Error('Azure DevOps profile returned no authenticated user');
      return name;
    },

    viewerPermission: (repo) => {
      // Bit 1 = Administer, Bit 4 = Contribute, Bit 2 = GenericRead (Azure DevOps Git Repositories namespace).
      if (hasGitPermission(repo, 1)) return 'ADMIN';
      if (hasGitPermission(repo, 4)) return 'WRITE';
      return 'READ';
    },

    permission: (repo, login) => {
      const target = login.toLowerCase();
      const members = listProjectTeamMembers(repo);
      let found: 'admin' | 'write' | 'none' = 'none';
      for (const m of members) {
        if (m.login.toLowerCase() === target) {
          if (m.isTeamAdmin) return 'admin';
          found = 'write';
        }
      }
      return found;
    },

    admins: (repo) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const m of listProjectTeamMembers(repo)) {
        if (!m.isTeamAdmin) continue;
        const key = m.login.toLowerCase();
        if (!seen.has(key)) { seen.add(key); out.push(m.login); }
      }
      return out;
    },

    teamMembers: (org, team) => {
      const cfg = envConfig();
      let base: string;
      let project: string;
      if (!cfg.hasOrg) {
        const parts = org.split('/').filter(Boolean);
        if (parts.length !== 2 || !FIRST_SEG.test(parts[0]!) || !SAFE_SEG.test(parts[1]!)) {
          throw new Error(`Azure DevOps teamMembers requires org/project when AZURE_DEVOPS_ORG_URL is unset: ${org}`);
        }
        base = `${cfg.origin}/${enc(parts[0]!)}`;
        project = parts[1]!;
      } else {
        if (!FIRST_SEG.test(org)) throw new Error(`Invalid Azure DevOps project: ${org}`);
        base = cfg.baseUrl;
        project = org;
      }
      if (!team || /[\p{Cc}\p{Cf}]/u.test(team)) throw new Error(`Invalid Azure DevOps team: ${team}`);
      const res = reqJson<{ value?: { identity?: AzureIdentity }[] }>(
        'GET',
        `${base}/_apis/projects/${enc(project)}/teams/${enc(team)}/members?api-version=${API_VERSION}`,
      );
      return (res.value ?? []).flatMap((m) => {
        const login = identityLogin(m.identity);
        return login ? [login] : [];
      });
    },

    teamSlug: (_orgId, team) => String(team),

    ownerAccount: (repo) => {
      targetOf(repo);
      return { type: 'Organization', id: 0 };
    },

    rateLimits: () => {
      const current = now();
      const paused = current < rateState.pausedUntil;
      const pauseReset = Math.ceil(rateState.pausedUntil / 1000);
      const entry = {
        limit: rateState.limit,
        remaining: paused ? 0 : rateState.remaining,
        reset: paused ? Math.max(rateState.reset, pauseReset) : rateState.reset,
      };
      return { core: entry, graphql: { ...entry } };
    },

    repository: (repo) => {
      const meta = getRepoMeta(repo);
      return { admin: provider.viewerPermission(repo) === 'ADMIN', defaultBranch: stripRef(meta.defaultBranch) || 'main' };
    },

    rulesets: (repo) => getPolicyConfigs(repo).map((cfg): Ruleset => ({
      target: 'branch',
      active: cfg.isEnabled !== false && !cfg.isDeleted,
      bypassed: false,
      include: (cfg.settings?.scope ?? []).flatMap((s) => (s.refName ? [s.refName] : [])),
      exclude: [],
      rules: [mapPolicyRuleType(cfg)],
    })),

    // The branch's policies (https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies): minimum number of reviewers sets
    // the approvals and, by its last iteration vote, the approval after the last push; comment requirements the thread resolution;
    // build and status policies name checks; the merge strategy policy the allowed methods, linear without basic or semi-linear merge.
    // A merge strategy policy of the older form sets useSquashMerge alone: squash where true, else basic merge.
    branchRules: (repo, branch) => {
      const r = noRules();
      const found = branchPolicies(repo, branch);
      const typed = (id: string) => found.filter((cfg) => cfg.type?.id?.toLowerCase() === id);
      const reviewers = typed('fa4e907d-c16b-4a4c-9dfa-4906e5d171dd');
      r.approvals = Math.max(0, ...reviewers.map((cfg) => Number(cfg.settings?.['minimumApproverCount']) || 0));
      r.lastPushApproval = reviewers.some((cfg) => cfg.settings?.['requireVoteOnLastIteration'] === true);
      r.resolvedThreads = typed('c6a1889d-b943-4856-b76f-9e46bb6b0df2').length > 0;
      // The blocking policy of automatically included reviewers, by its path filters (none: every file); a ! filter leaves paths out, which is not read. An id is a group's or a user's.
      r.requiredReviewers = typed(REVIEWERS_POLICY).flatMap((c) => {
        const filters = (c.settings?.['filenamePatterns'] as string[] | undefined) ?? [];
        const patterns = filters.length ? filters.filter((f) => !f.startsWith('!')).flatMap(fnmatchOf) : ['**'];
        return patterns.length ? ((c.settings?.['requiredReviewerIds'] as string[] | undefined) ?? []).map((team) => ({ patterns, team })) : [];
      });
      r.requiredChecks = [...new Set([...typed('0609b952-1397-4640-95ec-e00a01b2c241'), ...typed('cbdc66da-9728-4af8-aada-9a5a32e4a226')].map(policyName))];
      for (const cfg of typed('fa4e907d-c16b-4a4c-9dfa-4916e5d171ab')) {
        const older = !['allowNoFastForward', 'allowSquash', 'allowRebase', 'allowRebaseMerge'].some((key) => Object.hasOwn(cfg.settings ?? {}, key));
        const squash = cfg.settings?.['useSquashMerge'] === true;
        const allowed = (key: string) => (older ? (key === 'allowSquash' ? squash : key === 'allowNoFastForward' && !squash) : cfg.settings?.[key] === true);
        // Semi-linear merge (allowRebaseMerge) rebases, then makes a merge commit: a merge.
        const own = [...(allowed('allowNoFastForward') || allowed('allowRebaseMerge') ? ['merge' as const] : []), ...(allowed('allowSquash') ? ['squash' as const] : []), ...(allowed('allowRebase') ? ['rebase' as const] : [])];
        r.mergeMethods = (r.mergeMethods ?? own).filter((m) => own.includes(m));
        r.linearHistory ||= !allowed('allowNoFastForward') && !allowed('allowRebaseMerge');
      }
      return r;
    },

    // Azure Repos has no releases.
    latestRelease: (repo) => {
      targetOf(repo);
      return null;
    },

    branchTip: (repo, branch) => {
      const oid = provider.branchHead(repo, branch);
      if (!oid) throw new Error(`Branch not found: ${branch}`);
      return oid;
    },

    branchHead: (repo, branch) => {
      const t = targetOf(repo);
      try {
        const res = reqJson<{ value?: { name?: string; objectId?: string }[] }>(
          'GET',
          `${t.gitApi}/refs?filter=${enc(`heads/${branch}`)}&api-version=${API_VERSION}`,
        );
        const target = `refs/heads/${branch}`;
        const found = (res.value ?? []).find((r) => r.name === target);
        return found?.objectId ?? null;
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },

    commit: (repo, sha) => {
      const t = targetOf(repo);
      const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
      return { message: c.comment ?? '', date: c.committer?.date ?? c.author?.date ?? null };
    },

    commitDate: (repo, sha) => provider.commit(repo, sha).date ?? '',

    commitParents: (repo, sha) => {
      const t = targetOf(repo);
      const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
      return c.parents ?? [];
    },

    compareStatus: (repo, base, head, _onePage) => {
      const t = targetOf(repo);
      const diff = reqJson<{ aheadCount?: number; behindCount?: number }>(
        'GET',
        `${t.gitApi}/diffs/commits?baseVersion=${enc(base)}&baseVersionType=${versionType(base)}&targetVersion=${enc(head)}&targetVersionType=${versionType(head)}&api-version=${API_VERSION}`,
      );
      const ahead = diff.aheadCount ?? 0;
      const behind = diff.behindCount ?? 0;
      if (ahead > 0 && behind > 0) return 'diverged';
      if (ahead > 0) return 'ahead';
      if (behind > 0) return 'behind';
      return 'identical';
    },

    comparedFiles: (repo, base, head): ComparedFile[] | null => {
      const t = targetOf(repo);
      const diff = reqJson<{ allChangesIncluded?: boolean; changes?: { item?: { path?: string; isFolder?: boolean; gitObjectType?: string }; changeType?: string; originalPath?: string; sourceServerItem?: string }[] }>(
        'GET',
        `${t.gitApi}/diffs/commits?baseVersion=${enc(base)}&baseVersionType=${versionType(base)}&targetVersion=${enc(head)}&targetVersionType=${versionType(head)}&$top=300&api-version=${API_VERSION}`,
      );
      if (diff.allChangesIncluded === false || !Array.isArray(diff.changes)) return null;
      return diff.changes
        .filter((c) => !c.item?.isFolder && c.item?.gitObjectType !== 'tree')
        .map((c): ComparedFile => {
          const prev = c.originalPath ?? c.sourceServerItem;
          return {
            path: (c.item?.path ?? '').replace(/^\/+/, ''),
            previousPath: prev ? prev.replace(/^\/+/, '') : null,
            status: mapChangeStatus(c.changeType),
            additions: 0,
            patch: null,
          };
        });
    },

    treeFiles: (repo, ref) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: { path?: string; isFolder?: boolean; gitObjectType?: string }[] }>(
        'GET',
        `${t.gitApi}/items?recursionLevel=Full&versionDescriptor.version=${enc(ref)}&versionDescriptor.versionType=${versionType(ref)}&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((i) => !i.isFolder && i.gitObjectType !== 'tree' && i.path && i.path !== '/')
        .map((i) => i.path!.replace(/^\/+/, ''));
    },

    treeLinks: (repo, sha) => ({ truncated: false, links: treeOf(repo, sha).filter((e) => e.mode === '120000').map((e) => [e.path, e.sha]) }),
    treeBlobs: (repo, sha, name) => ({ truncated: false, blobs: treeOf(repo, sha).filter((e) => e.type === 'blob' && e.mode !== '120000' && mayBeNamed(e.path, name)).map((e) => [e.path, e.sha]) }),

    blobText: (repo, sha) => {
      const t = targetOf(repo);
      return reqText(`${t.gitApi}/blobs/${validateSha(sha)}?$format=text&api-version=${API_VERSION}`);
    },

    folderFiles: (repo, path) => {
      const t = targetOf(repo);
      const norm = safePath(path);
      const res = reqJson<{ value?: { path?: string; isFolder?: boolean; gitObjectType?: string }[] }>(
        'GET',
        `${t.gitApi}/items?scopePath=${enc(norm)}&recursionLevel=OneLevel&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((i) => !i.isFolder && i.gitObjectType !== 'tree' && i.path && i.path !== norm)
        .map((i) => i.path!.split('/').pop()!)
        .filter(Boolean);
    },

    rawFile: (repo, path) => {
      const t = targetOf(repo);
      return reqText(`${t.gitApi}/items?path=${enc(safePath(path))}&api-version=${API_VERSION}`);
    },

    triggerEvents: (...ask) => repositoryEvents(() => provider, {
      // The pull requests created after since and those closed after it, by Azure's time range of the search.
      pulls: (repo, since) => {
        const t = targetOf(repo);
        const read = (range: string) => reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?${new URLSearchParams({ 'searchCriteria.status': 'all', 'searchCriteria.queryTimeRangeType': range, 'searchCriteria.minTime': since, $top: '100', 'api-version': API_VERSION }).toString()}`).value ?? [];
        const found = new Map([...read('created'), ...read('closed')].map((p) => [p.pullRequestId, p]));
        return [...found.values()].map((p) => ({
          number: p.pullRequestId, title: p.title ?? '', url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: p.pullRequestId }), base: stripRef(p.targetRefName),
          author: identityLogin(p.createdBy), labels: (p.labels ?? []).filter((l) => l.active !== false).map((l) => l.name), created: p.creationDate ?? '',
          closed: p.closedDate ?? null, merged: p.status === 'completed' ? p.closedDate ?? null : null,
        }));
      },
      // The active pull requests with Azure's merge status and, for the newest PER_POLL, the checks of its statuses and policies.
      // shortcut: the list has no update time, so these are the newest created; page by activity once Azure reports one.
      open: (repo, _since, checked) => (reqJson<{ value?: AzurePr[] }>('GET', `${targetOf(repo).gitApi}/pullrequests?searchCriteria.status=active&$top=100&api-version=${API_VERSION}`).value ?? []).map((p, i) => ({
        number: p.pullRequestId, title: p.title ?? '', url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: p.pullRequestId }), base: stripRef(p.targetRefName),
        labels: (p.labels ?? []).filter((l) => l.active !== false).map((l) => l.name), head: p.lastMergeSourceCommit?.commitId ?? '', updated: p.closedDate ?? p.creationDate ?? '',
        conflicted: p.mergeStatus === 'conflicts', checks: checked && i < PER_POLL ? prChecksFor(repo, p) : null,
      })),
      // The system threads of the newest PER_POLL active pull requests, each one read.
      pullEvents: (repo, _since, event) => {
        const t = targetOf(repo);
        return (reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?searchCriteria.status=active&$top=${PER_POLL}&api-version=${API_VERSION}`).value ?? []).flatMap((p) => {
          const url = azureLinks.webUrl(repo, { kind: 'pullRequest', number: p.pullRequestId });
          return (reqJson<{ value?: AzureThread[] }>('GET', `${t.gitApi}/pullrequests/${p.pullRequestId}/threads?api-version=${API_VERSION}`).value ?? []).flatMap((th) => threadEvents(p, th, event, url));
        });
      },
      runs: (repo, since) => {
        const t = targetOf(repo);
        const meta = getRepoMeta(repo);
        return (reqJson<{ value?: AzureBuild[] }>('GET', `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&statusFilter=completed&minTime=${enc(since)}&queryOrder=finishTimeDescending&$top=100&api-version=${API_VERSION}`).value ?? [])
          .map((b) => ({
            // A pull request's build runs on refs/pull/<n>/merge: its branch is the pull request's source branch.
            id: b.id, attempt: 1, workflow: b.definition?.name ?? b.buildNumber ?? String(b.id), branch: b.triggerInfo?.['pr.sourceBranch'] ? stripRef(b.triggerInfo['pr.sourceBranch']) : b.sourceBranch ? stripRef(b.sourceBranch) : null,
            conclusion: mapBuildResult(b.result), at: b.lastChangedDate ?? b.finishTime ?? '', url: b['_links']?.web?.href ?? azureLinks.webUrl(repo, { kind: 'run', number: b.id }), number: b.id,
            // A pull request's build whose source branch it does not name counts as a fork's.
            fork: b.triggerInfo?.['pr.isFork']?.toLowerCase() === 'true' || (!b.triggerInfo?.['pr.sourceBranch'] && (b.sourceBranch ?? '').startsWith('refs/pull/')),
          }));
      },
    }, 'Azure DevOps')(...ask),
    pullRequests: (repo, { state, head, author, limit }) => {
      const t = targetOf(repo);
      const status = state === 'open' ? 'active' : state === 'merged' ? 'completed' : 'all';
      const qs = new URLSearchParams({ 'searchCriteria.status': status, 'api-version': API_VERSION });
      if (head) qs.set('searchCriteria.sourceRefName', `refs/heads/${head}`);
      if (limit && !author) qs.set('$top', String(limit));
      const res = reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?${qs.toString()}`);
      let items = res.value ?? [];
      if (author) {
        const wanted = (author === '@me' ? provider.login() : author).toLowerCase();
        items = items.filter((pr) => (identityLogin(pr.createdBy) ?? '').toLowerCase() === wanted);
      }
      items.sort((a, b) => (b.creationDate ?? '').localeCompare(a.creationDate ?? ''));
      if (limit !== undefined) items = items.slice(0, limit);
      return items.map((pr): PullRequestRef => ({
        number: pr.pullRequestId,
        title: pr.title ?? '',
        url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId }),
        headRefName: stripRef(pr.sourceRefName),
        headRefOid: pr.lastMergeSourceCommit?.commitId ?? '',
        isCrossRepository: Boolean(pr.forkSource),
        labels: labelsOfPr(repo, pr),
        createdAt: pr.creationDate ?? '',
        closedAt: pr.closedDate ?? null,
      }));
    },

    openPullRequestList: (repo, limit): ListedPullRequest[] => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: AzurePr[] }>(
        'GET',
        `${t.gitApi}/pullrequests?searchCriteria.status=active&$top=${limit}&api-version=${API_VERSION}`,
      );
      return (res.value ?? []).slice(0, limit).map((pr) => {
        const open = toOpenPr(repo, pr);
        const { paths, count } = getPrFiles(repo, pr.pullRequestId);
        return { ...open, files: paths.slice(0, 100).map((path) => ({ path })), changedFiles: count };
      });
    },

    pullRequest: (repo, n): PullRequest => {
      const pr = getPr(repo, n);
      const st = pr.status.toLowerCase();
      const state = st === 'completed' ? 'MERGED' : st === 'abandoned' ? 'CLOSED' : 'OPEN';
      const authorLogin = identityLogin(pr.createdBy);
      const autoId = pr.autoCompleteSetBy?.id;
      let { mergeStateStatus } = mapMergeState(pr);
      if (state === 'OPEN' && mergeStateStatus === 'CLEAN' && checksBlocking(prChecksFor(repo, pr))) {
        mergeStateStatus = 'BLOCKED';
      }
      return {
        number: pr.pullRequestId,
        title: pr.title ?? '',
        url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId }),
        state,
        author: authorLogin ? { login: authorLogin } : null,
        body: pr.description ?? '',
        headRefName: stripRef(pr.sourceRefName),
        headRefOid: pr.lastMergeSourceCommit?.commitId ?? '',
        baseRefName: stripRef(pr.targetRefName),
        isDraft: Boolean(pr.isDraft),
        isCrossRepository: Boolean(pr.forkSource),
        labels: labelsOfPr(repo, pr),
        mergeStateStatus,
        reviewDecision: state === 'OPEN' ? mapReviewDecision(pr) : '',
        autoMerge: Boolean(autoId && autoId !== NIL_GUID),
        createdAt: pr.creationDate ?? '',
        closedAt: pr.closedDate ?? null,
        mergedAt: st === 'completed' ? (pr.closedDate ?? null) : null,
        mergeCommit: pr.lastMergeCommit?.commitId ?? null,
      };
    },

    pullRequestCommits: (repo, n) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: { commitId?: string }[] }>(
        'GET',
        `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}/commits?api-version=${API_VERSION}`,
      );
      // Azure returns newest-first; contract requires oldest-first.
      return (res.value ?? []).flatMap((c) => (c.commitId ? [c.commitId] : [])).toReversed();
    },

    closingIssues: (repo, n) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: { id?: string }[] }>(
        'GET',
        `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}/workitems?api-version=${API_VERSION}`,
      );
      return (res.value ?? []).flatMap((w) => {
        if (!w.id || !POSITIVE_INT.test(w.id)) return [];
        const num = Number(w.id);
        return Number.isSafeInteger(num) ? [{ repo, number: num }] : [];
      });
    },

    pullRequestState: (repo, n) => {
      const pr = getPr(repo, validateId(n, 'pull request'));
      const st = pr.status.toLowerCase();
      if (st === 'completed') return { state: 'closed', merged: true };
      if (st === 'abandoned') return { state: 'closed', merged: false };
      return { state: 'open', merged: false };
    },

    testMerge: (repo, n) => {
      const pr = getPr(repo, n);
      return { head: pr.lastMergeSourceCommit?.commitId ?? '', merge: pr.lastMergeCommit?.commitId ?? '' };
    },

    pullRequestFiles: (repo, n) => getPrFiles(repo, n).paths,

    commitVerifications: (repo, n) => provider.pullRequestCommits(repo, n).map(() => 'false'),

    createPullRequest: (repo, head, base, title, body) => {
      const t = targetOf(repo);
      const created = reqJson<AzurePr>('POST', `${t.gitApi}/pullrequests?api-version=${API_VERSION}`, {
        body: { sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, title, description: body },
      });
      return azureLinks.webUrl(repo, { kind: 'pullRequest', number: created.pullRequestId });
    },

    stackPullRequest: () => { throw new Error('Azure DevOps has no stacked pull requests'); },
    mergeStack: () => { throw new Error('Azure DevOps has no stacked pull requests'); },

    editPullRequestBody: (repo, n, body) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, {
        body: { description: body },
      });
    },

    mergePullRequest: (repo, n, head) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const expected = validateSha(head);
      const before = getPr(repo, id);
      if (before.status.toLowerCase() !== 'active') {
        throw new Error(`Refusing to complete pull request #${id}: status is ${before.status}`);
      }
      const beforeHead = before.lastMergeSourceCommit?.commitId ?? '';
      if (beforeHead.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(`Refusing to complete pull request #${id}: head commit ${beforeHead} does not match expected ${expected}`);
      }
      reqJson('PATCH', `${t.gitApi}/pullrequests/${id}?api-version=${API_VERSION}`, {
        body: {
          status: 'completed',
          lastMergeSourceCommit: { commitId: expected },
          completionOptions: { mergeStrategy: 'squash' },
        },
      });
      const after = getPr(repo, id);
      const afterHead = after.lastMergeSourceCommit?.commitId ?? '';
      if (after.status.toLowerCase() !== 'completed' || afterHead.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(`Pull request #${id} completion check failed: status=${after.status}, head=${afterHead}`);
      }
    },

    disableAutoMerge: (repo, n) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, {
        body: { autoCompleteSetBy: { id: NIL_GUID } },
      });
    },

    // A pull request has labels and threads of its own, apart from the work items of its number.
    addPullRequestLabel: (repo, n, name) => {
      reqJson('POST', `${targetOf(repo).gitApi}/pullrequests/${validateId(n, 'pull request')}/labels?api-version=${API_VERSION}`, { body: { name } });
    },
    removePullRequestLabel: (repo, n, name) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const on = reqJson<{ value?: { name: string }[] }>('GET', `${t.gitApi}/pullrequests/${id}/labels?api-version=${API_VERSION}`).value ?? [];
      const label = on.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!label) throw httpError(404, `Label ${name} is not on pull request ${id}`);
      reqJson('DELETE', `${t.gitApi}/pullrequests/${id}/labels/${encodeURIComponent(label.name)}?api-version=${API_VERSION}`);
    },
    commentPullRequest: (repo, n, body) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const thread = reqJson<{ id: number }>('POST', `${t.gitApi}/pullrequests/${id}/threads?api-version=${API_VERSION}`, {
        body: { comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 },
      });
      return `${t.repoWeb}/pullrequest/${id}?_a=overview&discussionId=${thread.id}`;
    },

    mergeQueue: (repo, n) => {
      targetOf(repo);
      validateId(n, 'pull request');
      return { required: false, queued: false, removed: null };
    },

    enqueuePullRequest: () => { throw new Error('Azure DevOps has no merge queue (unsupported)'); },

    dequeuePullRequest: () => { throw new Error('Azure DevOps has no merge queue (unsupported)'); },

    pullRequestChecks: (n, repo) => {
      const resolved = repo ?? originFromCwd();
      const pr = getPr(resolved, validateId(n, 'pull request'));
      return prChecksFor(resolved, pr);
    },

    requestedReviewers: (repo, n) => {
      const pr = getPr(repo, n);
      const users: string[] = [];
      const teams: string[] = [];
      for (const r of pr.reviewers ?? []) {
        if (!r) continue;
        if (r.isContainer) {
          const name = r.displayName || r.uniqueName || r.id;
          if (name) teams.push(name);
        } else {
          const login = identityLogin(r);
          if (login) users.push(login);
        }
      }
      return { users, teams };
    },

    reviewersAt: (repo, n, head) => {
      const expected = validateSha(head);
      const pr = getPr(repo, n);
      if ((pr.lastMergeSourceCommit?.commitId ?? '').toLowerCase() !== expected.toLowerCase()) return [];
      const out: string[] = [];
      for (const r of pr.reviewers ?? []) {
        if (!r || r.isContainer) continue;
        const vote = r.vote ?? 0;
        if (vote === 10 || vote === 5 || vote === -10 || vote === -5) {
          const login = identityLogin(r);
          if (login) out.push(login);
        }
      }
      return out;
    },

    requestReviewers: (repo, n, { users, teams }) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      if (!users.length && !teams.length) return;
      const on = new Set((getPr(repo, id).reviewers ?? []).map((r) => (r?.id ?? '').toLowerCase()));
      const members = users.length ? listProjectTeamMembers(repo) : [];
      const teamList = teams.length
        ? (reqJson<{ value?: { id: string; name: string }[] }>('GET', `${t.base}/_apis/projects/${enc(t.project)}/teams?api-version=${API_VERSION}`).value ?? [])
        : [];
      for (const u of users) {
        const match = members.find((m) => m.login.toLowerCase() === u.toLowerCase() || m.id.toLowerCase() === u.toLowerCase());
        const reviewerId = match?.id ?? u;
        if (on.has(reviewerId.toLowerCase())) continue;
        reqJson('PUT', `${t.gitApi}/pullrequests/${id}/reviewers/${enc(reviewerId)}?api-version=${API_VERSION}`, { body: { vote: 0 } });
      }
      for (const team of teams) {
        const match = teamList.find((tm) => tm.name.toLowerCase() === team.toLowerCase() || tm.id.toLowerCase() === team.toLowerCase());
        const reviewerId = match?.id ?? team;
        if (on.has(reviewerId.toLowerCase())) continue;
        reqJson('PUT', `${t.gitApi}/pullrequests/${id}/reviewers/${enc(reviewerId)}?api-version=${API_VERSION}`, { body: { vote: 0 } });
      }
    },

    reviews: (repo, n, cached) => {
      const pr = getPr(repo, n, cached);
      const url = azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId });
      const at = pr.closedDate ?? pr.creationDate ?? '';
      return (pr.reviewers ?? []).flatMap((r): (Post & { state: string })[] => {
        if (!r || r.isContainer || !r.vote) return [];
        const state = r.vote >= 5 ? 'APPROVED' : r.vote <= -5 ? 'CHANGES_REQUESTED' : 'COMMENTED';
        return [{ author: identityLogin(r), association: 'NONE', body: '', at, url, state }];
      });
    },

    reviewComments: (repo, n, cached) => threadPosts(repo, n, cached, true),
    // A general thread, on no file, holds the pull request's comments.
    pullRequestComments: (repo, n, cached) => threadPosts(repo, n, cached, false).map(({ author, association, body, at, url }) => ({ author, association, body, at, url })),
    // A pull request label keeps no history.
    pullRequestLabelEvents: () => [],

    unresolvedThreads: (repo, n) => {
      const resolved = repo ?? originFromCwd();
      const t = targetOf(resolved);
      const id = validateId(n, 'pull request');
      const res = reqJson<{ value?: AzureThread[] }>('GET', `${t.gitApi}/pullrequests/${id}/threads?api-version=${API_VERSION}`);
      const out: Thread[] = [];
      for (const th of res.value ?? []) {
        if (th.isDeleted || isResolvedThread(th.status)) continue;
        const comments = (th.comments ?? []).filter((c) => !c.isDeleted && !isSystemComment(c));
        if (!comments.length) continue;
        const first = comments[0]!;
        const last = comments.at(-1)!;
        const author = identityLogin(first.author);
        const answered = comments.length > 1 && byAgent(last.content);
        out.push({
          id: `azure:${resolved}#${id}:${th.id}`,
          comment: String(th.id),
          bot: Boolean(first.author?.isContainer) || (author !== null && /\[bot\]$/i.test(author)),
          author,
          path: (th.threadContext?.filePath ?? '').replace(/^\/+/, ''),
          line: th.threadContext?.rightFileEnd?.line ?? th.threadContext?.rightFileStart?.line ?? th.threadContext?.leftFileStart?.line ?? null,
          ...(th.threadContext?.rightFileEnd == null && th.threadContext?.rightFileStart == null && th.threadContext?.leftFileStart != null ? { left: true as const } : {}),
          outdated: Boolean(th.threadContext && th.pullRequestThreadContext?.changeTrackingId === 0),
          url: `${t.repoWeb}/pullrequest/${id}?_a=overview&discussionId=${th.id}`,
          body: first.content ?? '',
          answeredBy: answered ? identityLogin(last.author) : null,
        });
      }
      return out;
    },

    replyInThread: (repo, n, comment, body) => {
      const resolved = repo ?? originFromCwd();
      const t = targetOf(resolved);
      const prId = validateId(n, 'pull request');
      const threadId = validateId(comment, 'thread');
      const res = reqJson<{ value?: AzureThread[] }>('GET', `${t.gitApi}/pullrequests/${prId}/threads?api-version=${API_VERSION}`);
      const thread = (res.value ?? []).find((th) => th.id === threadId && !th.isDeleted);
      if (!thread) throw new Error(`Azure DevOps pull request #${prId} has no thread ${threadId}`);
      const opening = (thread.comments ?? []).find((c) => !c.isDeleted && !isSystemComment(c));
      const parentCommentId = opening?.id ?? 1;
      reqJson('POST', `${t.gitApi}/pullrequests/${prId}/threads/${threadId}/comments?api-version=${API_VERSION}`, {
        body: { parentCommentId, content: body, commentType: 'text' },
      });
      return `${t.repoWeb}/pullrequest/${prId}?_a=overview&discussionId=${threadId}`;
    },

    resolveThread: (id) => {
      const m = THREAD_REF.exec(id);
      if (!m) throw new Error(`Invalid Azure DevOps thread id: ${id}`);
      const [, repo = '', prStr = '', threadStr = ''] = m;
      const t = targetOf(repo);
      const prId = validateId(prStr, 'pull request');
      const threadId = validateId(threadStr, 'thread');
      reqJson('PATCH', `${t.gitApi}/pullrequests/${prId}/threads/${threadId}?api-version=${API_VERSION}`, {
        body: { status: 'fixed' },
      });
    },

    runHeadRepository: (repo, id) => {
      const t = targetOf(repo);
      try {
        const b = reqJson<AzureBuild>('GET', `${t.projectApi}/build/builds/${validateId(id, 'build')}?api-version=${API_VERSION}`);
        return buildHeadRepo(repo, b) ?? '';
      } catch (e) {
        if (isNotFound(e)) return '';
        throw e;
      }
    },

    headRuns: (repo, head) => {
      const t = targetOf(repo);
      const sha = validateSha(head).toLowerCase();
      const meta = getRepoMeta(repo);
      const res = reqJson<{ value?: AzureBuild[] }>(
        'GET',
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((b) => (b.sourceVersion ?? '').toLowerCase() === sha || (b.triggerInfo?.['pr.sourceSha'] ?? '').toLowerCase() === sha)
        .map((b) => toCiRun(repo, b));
    },

    branchRuns: (repo, branch) => {
      const t = targetOf(repo);
      const meta = getRepoMeta(repo);
      const res = reqJson<{ value?: AzureBuild[] }>(
        'GET',
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&branchName=${enc(`refs/heads/${branch}`)}&api-version=${API_VERSION}`,
      );
      return (res.value ?? []).map((b) => toCiRun(repo, b));
    },

    completedRuns: (repo, branch) => {
      const t = targetOf(repo);
      const meta = getRepoMeta(repo);
      const res = reqCachedJson<{ value?: AzureBuild[] }>(
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&branchName=${enc(`refs/heads/${branch}`)}&statusFilter=completed&$top=100&api-version=${API_VERSION}`,
        true,
      );
      return (res.value ?? []).map((b) => toCiRun(repo, b));
    },

    activeWorkflows: (repo) => {
      const t = targetOf(repo);
      const res = reqCachedJson<{ value?: { id: number; queueStatus?: string }[] }>(
        `${t.projectApi}/build/definitions?api-version=${API_VERSION}`,
        true,
      );
      return (res.value ?? []).filter((d) => (d.queueStatus ?? '').toLowerCase() !== 'disabled').map((d) => d.id);
    },

    runJobs: (repo, id): RunJob[] => {
      const t = targetOf(repo);
      const buildId = validateId(id, 'build');
      const timeline = reqJson<{ records?: AzureTimelineRecord[] }>(
        'GET',
        `${t.projectApi}/build/builds/${buildId}/timeline?api-version=${API_VERSION}`,
      );
      const records = timeline.records ?? [];
      const jobs = records.filter((r) => r.type === 'Job');
      return jobs.map((job): RunJob => {
        const steps: RunStep[] = records
          .filter((r) => r.type === 'Task' && r.parentId === job.id)
          .map((s) => ({
            name: s.name ?? s.id,
            conclusion: mapBuildResult(s.result),
            startedAt: s.startTime ?? null,
            completedAt: s.finishTime ?? null,
          }));
        return {
          id: encodeJobLogId(buildId, job.log?.id ?? 0),
          name: job.name ?? job.id,
          conclusion: mapBuildResult(job.result),
          startedAt: job.startTime ?? null,
          completedAt: job.finishTime ?? null,
          steps,
        };
      });
    },

    jobLog: (repo, id) => {
      const t = targetOf(repo);
      const { buildId, logId } = decodeJobLogId(id);
      if (buildId < 1 || logId < 1) throw new Error(`Azure build job ${id} has no log`);
      return reqText(`${t.projectApi}/build/builds/${buildId}/logs/${logId}?api-version=${API_VERSION}`);
    },

    rerunFailed: (repo, id) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.projectApi}/build/builds/${validateId(id, 'build')}?retry=true&api-version=${API_VERSION}`, { body: {} });
    },

    // The active alerts of Advanced Security (an add-on, on Azure DevOps Services alone): none where the project lacks it or the token may not read it.
    // shortcut: the first 100 alerts of the default branch; page on the x-ms-continuationtoken header once a repository has more open ones.
    alerts: (repo, kind) => {
      const t = targetOf(repo), cfg = envConfig();
      const host = t.base.startsWith('https://dev.azure.com/') ? t.base.replace('https://dev.azure.com/', 'https://advsec.dev.azure.com/') : cfg.kind === 'services-vs' ? `https://advsec.dev.azure.com/${enc(cfg.org)}` : null;
      if (host === null) return [];
      const q = new URLSearchParams({ 'criteria.alertType': ALERT_TYPES[kind], 'criteria.states': 'active', top: '100', 'api-version': '7.2-preview.1' });
      let found: AzureAlert[];
      try {
        // The docs list a bare array; a list the API wraps elsewhere comes as { value }.
        const read = reqJson<AzureAlert[] | { value?: AzureAlert[] }>('GET', `${host}/${enc(t.project)}/_apis/alert/repositories/${enc(t.gitRepo)}/alerts?${q.toString()}`);
        found = Array.isArray(read) ? read : read.value ?? [];
      } catch (e) {
        if (isNotFound(e) || (e as { status?: number }).status === 403) return [];
        throw e;
      }
      return found.map((a) => ({
        number: a.alertId, severity: ALERT_SEVERITIES.has(a.severity ?? '') ? a.severity! : null, ecosystem: null,
        package: kind === 'dependabot' ? a.logicalLocations?.find((l) => l.kind === 'vulnerableDependency')?.fullyQualifiedName ?? a.title ?? null : null,
        manifest: kind === 'dependabot' ? a.physicalLocations?.[0]?.filePath ?? null : null, patched: null,
      }));
    },

    ownerRepositories: (owner): OwnedRepository[] => {
      const cfg = envConfig();
      const parts = owner.split('/').filter(Boolean);
      if (!parts.length || !FIRST_SEG.test(parts[0]!) || parts.slice(1).some((p) => !SAFE_SEG.test(p))) {
        throw new Error(`Invalid Azure DevOps owner: ${owner}`);
      }
      const out: OwnedRepository[] = [];
      if (!cfg.hasOrg) {
        const org = parts[0]!;
        const base = `${cfg.origin}/${enc(org)}`;
        const projects = parts[1]
          ? [{ name: parts[1] }]
          : (reqJson<{ value?: { name: string }[] }>('GET', `${base}/_apis/projects?api-version=${API_VERSION}`).value ?? []);
        for (const p of projects) {
          const repos = reqJson<{ value?: AzureRepo[] }>('GET', `${base}/${enc(p.name)}/_apis/git/repositories?api-version=${API_VERSION}`).value ?? [];
          for (const r of repos) {
            out.push({ nameWithOwner: `${org}/${p.name}/${r.name}`, isArchived: Boolean(r.isDisabled), isFork: Boolean(r.isFork), viewerPermission: 'WRITE' });
          }
        }
        return out;
      }
      const project = parts[0]!;
      const repos = reqJson<{ value?: AzureRepo[] }>('GET', `${cfg.baseUrl}/${enc(project)}/_apis/git/repositories?api-version=${API_VERSION}`).value ?? [];
      for (const r of repos) {
        out.push({ nameWithOwner: `${project}/${r.name}`, isArchived: Boolean(r.isDisabled), isFork: Boolean(r.isFork), viewerPermission: 'WRITE' });
      }
      return out;
    },

    defaultBranch: (repo, paths): DefaultBranch | null => {
      const t = targetOf(repo);
      const meta = getRepoMeta(repo);
      const name = stripRef(meta.defaultBranch) || 'main';
      const headOid = provider.branchHead(repo, name);
      if (!headOid) return null;
      const commitsRes = reqJson<{ value?: AzureCommit[] }>(
        'GET',
        `${t.gitApi}/commits?searchCriteria.itemVersion.version=${enc(headOid)}&searchCriteria.itemVersion.versionType=commit&$top=100&api-version=${API_VERSION}`,
      );
      const history = (commitsRes.value ?? []).map((c) => ({
        oid: c.commitId,
        bot: /\[bot\]$/i.test(c.author?.name ?? '') || /\[bot\]$/i.test(c.author?.email ?? ''),
      }));
      const state = summarizeChecks(provider.commitChecks(repo, headOid));
      const files = paths.map((p): string | null | false => {
        try {
          const content = reqText(
            `${t.gitApi}/items?path=${enc(safePath(p))}&versionDescriptor.version=${enc(headOid)}&versionDescriptor.versionType=commit&api-version=${API_VERSION}`,
          );
          return content.includes('\0') ? false : content;
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      });
      return { name, head: { oid: headOid, state, history }, files };
    },

    defaultBranchHead: (repo) => {
      const meta = getRepoMeta(repo);
      return provider.branchHead(repo, stripRef(meta.defaultBranch) || 'main');
    },

    openPullRequests: (asks): (OpenPullRequests | null)[] =>
      asks.map(({ repo, list }) => {
        try {
          const t = targetOf(repo);
          const meta = getRepoMeta(repo);
          const branch = stripRef(meta.defaultBranch) || 'main';
          const headOid = provider.branchHead(repo, branch);
          const head = headOid ? { oid: headOid, state: summarizeChecks(provider.commitChecks(repo, headOid)) } : null;
          const active = reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?searchCriteria.status=active&$top=100&api-version=${API_VERSION}`).value ?? [];
          return { count: active.length, prs: list > 0 ? active.slice(0, list).map((pr) => toOpenPr(repo, pr)) : null, head };
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      }),

    commitChecks: (repo, sha) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: AzureStatus[] }>('GET', `${t.gitApi}/commits/${validateSha(sha)}/statuses?api-version=${API_VERSION}`);
      return (res.value ?? []).map(mapStatusToCheck);
    },

    recentPullRequestChecks: (repo) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?searchCriteria.status=all&$top=20&api-version=${API_VERSION}`);
      const out: Check[] = [];
      for (const pr of res.value ?? []) {
        const st = pr.status.toLowerCase();
        if (st !== 'active' && st !== 'completed') continue;
        out.push(...prChecksFor(repo, pr));
      }
      return out;
    },

    headFiles: (repo, numbers) => {
      const out: { number: number; head: string; files: string[] }[] = [];
      for (const n of numbers) {
        try {
          const pr = getPr(repo, n);
          const { paths } = getPrFiles(repo, n);
          out.push({ number: n, head: pr.lastMergeSourceCommit?.commitId ?? '', files: paths.slice(0, 100) });
        } catch (e) {
          if (isNotFound(e)) continue;
          throw e;
        }
      }
      return out;
    },

    pullRequestDigest: (repo, numbers) => {
      const sorted = [...numbers].sort((a, b) => a - b);
      const snap = sorted.map((n) => {
        const pr = getPr(repo, n);
        const checks = prChecksFor(repo, pr);
        const counts = new Map<string, number>();
        for (const c of checks) {
          const key = `${c.state}:${c.conclusion ?? ''}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const reviewers = (pr.reviewers ?? []).map((r) => `${identityLogin(r) ?? ''}:${r?.vote ?? 0}`).sort();
        return {
          n,
          head: pr.lastMergeSourceCommit?.commitId ?? '',
          status: pr.status,
          draft: Boolean(pr.isDraft),
          merge: pr.mergeStatus ?? '',
          closedAt: pr.closedDate ?? '',
          reviewers,
          checks: [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)),
        };
      });
      return createHash('sha256').update(JSON.stringify(snap)).digest('hex');
    },
  };

  return provider;
};
