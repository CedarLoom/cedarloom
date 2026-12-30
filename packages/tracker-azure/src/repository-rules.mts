// What decides a merge on Azure DevOps: the checks and policies of a pull request, its merge state and review decision, the branch rules,
// and who may do what.
import { isDeepStrictEqual } from 'node:util';
import { checkStates } from '@cedarloom/config/merge';
import { visibilityOf } from '@cedarloom/contracts/names';
import { AZURE_FIRST, AZURE_SEGMENT, azureConfig } from '@cedarloom/contracts/origins';
import { type Check, type CheckState, noRules, type OwnedRepository, type RepositoryProvider, type Ruleset, statusDetail } from '@cedarloom/contracts/tracker';
import { isNotFound } from '@cedarloom/providers/tracker/http';
import { azureLinks, originFromCwd } from './links.mts';
import { azureRuleChanges } from './rule-changes.mts';
import { API_VERSION, type AzureApi, type AzureIdentity, type AzurePolicyConfig, type AzurePolicyEval, type AzurePr, type AzureRepo, type AzureStatus, enc, identityLogin, stripRef, targetOf, validateId, validateSha } from './repository-api.mts';

const POLICY_EVAL_VERSION = '7.1-preview.1';
// The Git Repositories security namespace and three of its permission bits.
const GIT_SECURITY_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87';
const ADMINISTER = 1;
const CONTRIBUTE = 4;
const BYPASS_ON_COMPLETE = 32768;
// The repositories one permission call asks for: their tokens, 80 characters each, keep its URL under 2,048.
const TOKENS_PER_CALL = 20;

// Azure DevOps Services answers for its identities on a host of its own; a server does on its own.
const identities = (base: string) => base.replace(/^https:\/\/dev\.azure\.com(?=\/)/i, 'https://vssps.dev.azure.com').replace(/^https:\/\/([a-z0-9-]+)\.visualstudio\.com(?=\/|$)/i, 'https://$1.vssps.visualstudio.com');

// The policy of the automatically included reviewers.
const REVIEWERS_POLICY = 'fd2167ab-b0be-447a-8ec8-39368250530e';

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

export function checksBlocking(checks: Check[]): boolean {
  return checkStates(checks).some((c) => c.state !== 'green');
}

export function summarizeChecks(checks: Check[]): CheckState {
  const states = checkStates(checks);
  if (!states.length) return null;
  if (states.some((c) => c.state === 'red')) return 'FAILURE';
  if (states.some((c) => c.state === 'pending')) return 'PENDING';
  return 'SUCCESS';
}

export function mapMergeState(pr: AzurePr): { mergeable: string; mergeStateStatus: string } {
  const ms = (pr.mergeStatus ?? '').toLowerCase();
  const mergeable = ms === 'conflicts' ? 'CONFLICTING' : ms === 'succeeded' ? 'MERGEABLE' : 'UNKNOWN';
  if (pr.isDraft) return { mergeable, mergeStateStatus: 'DRAFT' };
  if (ms === 'conflicts') return { mergeable, mergeStateStatus: 'DIRTY' };
  if (ms === 'failure' || ms === 'rejectedbypolicy') return { mergeable, mergeStateStatus: 'BLOCKED' };
  if (mapReviewDecision(pr) === 'CHANGES_REQUESTED') return { mergeable, mergeStateStatus: 'BLOCKED' };
  if (ms === 'succeeded') return { mergeable, mergeStateStatus: 'CLEAN' };
  return { mergeable, mergeStateStatus: 'UNKNOWN' };
}

export function mapReviewDecision(pr: AzurePr): string {
  const reviewers = (pr.reviewers ?? []).filter((r): r is NonNullable<AzureIdentity> => r !== null && !r.isContainer);
  if (reviewers.some((r) => (r.vote ?? 0) <= -5)) return 'CHANGES_REQUESTED';
  if (reviewers.some((r) => (r.vote ?? 0) >= 5)) return 'APPROVED';
  return '';
}

// The checks of a pull request: its newest statuses and its policy evaluations.
export const checksOf = ({ reqJson, getProjectId }: AzureApi) => (repo: string, pr: AzurePr): Check[] => {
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

// The members of the teams of a repository's project.
export const teamMembersOf = ({ reqJson }: AzureApi) => (repo: string): { login: string; id: string; isTeamAdmin: boolean }[] => {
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

export const azureRules = (api: AzureApi, self: () => RepositoryProvider) => {
  const { reqJson, getRepoMeta, getPr, getProjectId, rateLimits } = api;
  const prChecksFor = checksOf(api);
  const statusesOf = (repo: string, sha: string) => reqJson<{ value?: AzureStatus[] }>('GET', `${targetOf(repo).gitApi}/commits/${validateSha(sha)}/statuses?api-version=${API_VERSION}`).value ?? [];
  const listProjectTeamMembers = teamMembersOf(api);

  // The policies whose scope covers branch, and those of them that are enabled and blocking.
  const covering = (repo: string, branch: string): AzurePolicyConfig[] => {
    const fullRef = `refs/heads/${branch}`;
    return getPolicyConfigs(repo).filter((cfg) => {
      if (cfg.isDeleted) return false;
      const scopes = cfg.settings?.scope ?? [];
      return scopes.length === 0 || scopes.some((s) => {
        if (!s.refName) return true;
        if ((s.matchKind ?? '').toLowerCase() === 'prefix') return fullRef.startsWith(s.refName);
        return s.refName === fullRef;
      });
    });
  };
  const branchPolicies = (repo: string, branch: string) => covering(repo, branch).filter((cfg) => cfg.isEnabled !== false && cfg.isBlocking !== false);

  const getPolicyConfigs = (repo: string): AzurePolicyConfig[] => {
    const t = targetOf(repo);
    const meta = getRepoMeta(repo);
    const res = reqJson<{ value?: AzurePolicyConfig[] }>('GET', `${t.projectApi}/policy/configurations?api-version=${API_VERSION}`);
    return (res.value ?? []).filter((cfg) => {
      const scopes = cfg.settings?.scope ?? [];
      return scopes.length === 0 || scopes.some((s) => !s.repositoryId || s.repositoryId.toLowerCase() === meta.id.toLowerCase());
    });
  };

  // Whether the login has the permission of bit on each repository, by its token in the Git Repositories namespace.
  const allowed = (base: string, tokens: string[], bit: number): boolean[] => {
    let value: boolean[] | undefined;
    try {
      ({ value } = reqJson<{ value?: boolean[] }>('GET', `${base}/_apis/permissions/${GIT_SECURITY_NAMESPACE}/${bit}?tokens=${enc(tokens.join(','))}&api-version=${API_VERSION}`));
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
    return tokens.map((_, i) => value?.[i] === true);
  };
  const gitToken = (projectId: string, repoId: string) => `repoV2/${projectId}/${repoId}`;

  // The repositories of a listing below base, each with the login's permission. Where the host refuses to tell it (a 4xx answer), a
  // repository counts as read only. A rate limit, a timeout, a server error or no answer says nothing about a permission: it fails the listing,
  // and the watcher keeps its last one.
  const owned = (base: string, prefix: string, repos: AzureRepo[]): OwnedRepository[] => {
    const out: OwnedRepository[] = [];
    for (let i = 0; i < repos.length; i += TOKENS_PER_CALL) {
      const some = repos.slice(i, i + TOKENS_PER_CALL);
      const tokens = some.map((r) => gitToken(r.project?.id ?? '', r.id));
      let admin: boolean[] = [], write: boolean[] = [];
      try {
        admin = allowed(base, tokens, ADMINISTER);
        write = allowed(base, tokens, CONTRIBUTE);
      } catch (e) {
        const { status = 0 } = e as { status?: number };
        if (status < 400 || status >= 500 || status === 408 || status === 429) throw e;
      }
      out.push(...some.map((r, n) => ({
        nameWithOwner: `${prefix}/${r.name}`, isArchived: Boolean(r.isDisabled), isFork: Boolean(r.isFork),
        viewerPermission: !r.project?.id ? 'READ' : admin[n] ? 'ADMIN' : write[n] ? 'WRITE' : 'READ',
      })));
    }
    return out;
  };

  // The authenticated user: the connection data of an organization names it, else the profile does.
  const own = (): { id: string | undefined; login: string } => {
    const cfg = azureConfig();
    if (cfg.hasOrg) {
      const data = reqJson<{ authenticatedUser?: { id?: string; providerDisplayName?: string; properties?: { Account?: { $value?: string } } } }>(
        'GET',
        `${cfg.baseUrl}/_apis/connectionData`,
      );
      const u = data.authenticatedUser;
      const name = u?.properties?.Account?.$value || u?.providerDisplayName || u?.id || '';
      if (!name) throw new Error('Azure DevOps connectionData returned no authenticated user');
      return { id: u?.id, login: name };
    }
    const profile = reqJson<{ emailAddress?: string; publicAlias?: string; id?: string }>(
      'GET',
      `https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=${API_VERSION}`,
    );
    const name = profile.emailAddress || profile.publicAlias || profile.id || '';
    if (!name) throw new Error('Azure DevOps profile returned no authenticated user');
    return { id: profile.id, login: name };
  };

  return {
    login: () => own().login,
    // Whoever is in no team of the project is not looked up; a member without an identity id has its login in its place.
    account: (of) => {
      const found = of ? listProjectTeamMembers(of.repo).find((m) => m.login.toLowerCase() === of.login.toLowerCase() && m.id !== m.login) : own();
      if (!found?.id) throw new Error('Azure DevOps names no such account');
      return { host: azureConfig().host, id: found.id, login: found.login };
    },

    viewerPermission: (repo) => {
      const token = [gitToken(getProjectId(repo), getRepoMeta(repo).id)];
      const { base } = targetOf(repo);
      return allowed(base, token, ADMINISTER)[0] ? 'ADMIN' : allowed(base, token, CONTRIBUTE)[0] ? 'WRITE' : 'READ';
    },

    // A project team's member with the Contribute permission on the repository writes. Whoever is in no team of the project is not looked up.
    permission: (repo, login) => {
      const mine = listProjectTeamMembers(repo).filter((m) => m.login.toLowerCase() === login.toLowerCase());
      const { base } = targetOf(repo), id = mine[0]?.id;
      if (!id || id === login) return 'none';
      const token = gitToken(getProjectId(repo), getRepoMeta(repo).id);
      const descriptor = reqJson<{ value?: ({ descriptor?: string } | null)[] }>('GET', `${identities(base)}/_apis/identities?identityIds=${enc(id)}&queryMembership=None&api-version=${API_VERSION}`).value?.[0]?.descriptor;
      if (!descriptor) return 'none';
      const lists = reqJson<{ value?: { token?: string; acesDictionary?: Record<string, { extendedInfo?: { effectiveAllow?: number; effectiveDeny?: number } }> }[] }>('GET', `${base}/_apis/accesscontrollists/${GIT_SECURITY_NAMESPACE}?token=${enc(token)}&descriptors=${enc(descriptor)}&includeExtendedInfo=true&recurse=false&api-version=${API_VERSION}`).value ?? [];
      const { effectiveAllow = 0, effectiveDeny = 0 } = Object.entries(lists[0]?.acesDictionary ?? {}).find(([key]) => key.toLowerCase() === descriptor.toLowerCase())?.[1].extendedInfo ?? {};
      if (!(effectiveAllow & ~effectiveDeny & CONTRIBUTE)) return 'none';
      return mine.some((m) => m.isTeamAdmin) ? 'admin' : 'write';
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
      const cfg = azureConfig();
      let base: string;
      let project: string;
      if (!cfg.hasOrg) {
        const parts = org.split('/').filter(Boolean);
        if (parts.length !== 2 || !AZURE_FIRST.test(parts[0]!) || !AZURE_SEGMENT.test(parts[1]!)) {
          throw new Error(`Azure DevOps teamMembers requires org/project when AZURE_DEVOPS_ORG_URL is unset: ${org}`);
        }
        base = `${cfg.origin}/${enc(parts[0]!)}`;
        project = parts[1]!;
      } else {
        if (!AZURE_FIRST.test(org)) throw new Error(`Invalid Azure DevOps project: ${org}`);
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

    rateLimits,

    repository: (repo) => {
      const meta = getRepoMeta(repo);
      return { admin: self().viewerPermission(repo) === 'ADMIN', defaultBranch: stripRef(meta.defaultBranch) || 'main' };
    },
    repositorySettings: () => ({}),
    ...azureRuleChanges(api, covering),
    // A repository has its project's visibility.
    visibility: (repo) => visibilityOf(getRepoMeta(repo).project?.visibility),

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
      // The permission bypasses every policy of the branch, so each rule read from one.
      const none = noRules(), set = (Object.keys(r) as (keyof typeof r)[]).filter((k) => !isDeepStrictEqual(r[k], none[k]));
      if (set.length && allowed(targetOf(repo).base, [gitToken(getProjectId(repo), getRepoMeta(repo).id)], BYPASS_ON_COMPLETE)[0]) {
        r.bypassed = ['the branch policies'];
        r.bypassable = set;
      }
      return r;
    },

    ownerRepositories: (owner): OwnedRepository[] => {
      const cfg = azureConfig();
      const parts = owner.split('/').filter(Boolean);
      if (!parts.length || !AZURE_FIRST.test(parts[0]!) || parts.slice(1).some((p) => !AZURE_SEGMENT.test(p))) {
        throw new Error(`Invalid Azure DevOps owner: ${owner}`);
      }
      if (!cfg.hasOrg) {
        const org = parts[0]!;
        const base = `${cfg.origin}/${enc(org)}`;
        const projects = parts[1]
          ? [{ name: parts[1] }]
          : (reqJson<{ value?: { name: string }[] }>('GET', `${base}/_apis/projects?api-version=${API_VERSION}`).value ?? []);
        return projects.flatMap((p) => owned(base, `${org}/${p.name}`, reqJson<{ value?: AzureRepo[] }>('GET', `${base}/${enc(p.name)}/_apis/git/repositories?api-version=${API_VERSION}`).value ?? []));
      }
      const project = parts[0]!;
      return owned(cfg.baseUrl, project, reqJson<{ value?: AzureRepo[] }>('GET', `${cfg.baseUrl}/${enc(project)}/_apis/git/repositories?api-version=${API_VERSION}`).value ?? []);
    },

    pullRequestChecks: (n, repo) => {
      const resolved = repo ?? originFromCwd();
      const pr = getPr(resolved, validateId(n, 'pull request'));
      return prChecksFor(resolved, pr);
    },

    commitChecks: (repo, sha) => statusesOf(repo, sha).map(mapStatusToCheck),
    checkDetails: (repo, sha) => statusesOf(repo, sha).map((s) => statusDetail(mapStatusToCheck(s), s.description)),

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

  } satisfies Partial<RepositoryProvider>;
};
