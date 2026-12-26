// What decides a merge on Gitea and Forgejo: the checks of a commit, the reviews, the branch protections, and who may do what.
import { giteaRuleChanges } from './rule-changes.mts';
import { type Check, type CheckState, noRules, type OwnedRepository, type RepositoryProvider, type Ruleset } from '@cedarloom/contracts/tracker';
import { type GiteaApi, type GtBranchProtection, type GtCombinedStatus, type GtRepo, type GtReview, type GtStatus, type GtTeam, type GtUser, permOf, positiveId, repoPath, safeSegment } from './api.mts';

const normalizeStatus = (raw: string | undefined): { state: 'pending' | 'completed'; conclusion: string | null } => {
  switch ((raw ?? '').toLowerCase()) {
    case 'success': return { state: 'completed', conclusion: 'SUCCESS' };
    case 'failure': return { state: 'completed', conclusion: 'FAILURE' };
    case 'error': return { state: 'completed', conclusion: 'ERROR' };
    case 'warning': return { state: 'completed', conclusion: 'NEUTRAL' };
    // Gitea 1.25 and later and Forgejo, for a job they skipped.
    case 'skipped': return { state: 'completed', conclusion: 'SKIPPED' };
    default: return { state: 'pending', conclusion: null };
  }
};

const combinedStateOf = (raw: string | undefined): CheckState => {
  switch ((raw ?? '').toLowerCase()) {
    case 'success': return 'SUCCESS';
    case 'failure': return 'FAILURE';
    case 'error': return 'ERROR';
    case 'warning': return 'FAILURE';
    case 'pending': return 'PENDING';
    default: return null;
  }
};

export const reviewStateOf = (r: GtReview): string => {
  if (r.dismissed) return 'DISMISSED';
  switch (r.state.toUpperCase()) {
    case 'APPROVED': return 'APPROVED';
    case 'REQUEST_CHANGES':
    case 'CHANGES_REQUESTED': return 'CHANGES_REQUESTED';
    case 'COMMENT':
    case 'COMMENTED': return 'COMMENTED';
    default: return r.state.toUpperCase();
  }
};

export const reviewDecisionOf = (reviews: GtReview[]): string => {
  const latest = new Map<string, string>();
  for (const r of reviews) {
    const login = r.user?.login;
    if (!login) continue;
    const st = reviewStateOf(r);
    if (st === 'APPROVED' || st === 'CHANGES_REQUESTED' || st === 'DISMISSED') latest.set(login.toLowerCase(), st);
  }
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  if (states.includes('APPROVED')) return 'APPROVED';
  return '';
};

const covers = (pattern: string, name: string) =>
  new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name);

const rulesOfProtection = (bp: GtBranchProtection): string[] => {
  const rules: string[] = [];
  if (bp.enable_push === false || bp.enable_push_whitelist || (bp.required_approvals ?? 0) > 0 || bp.block_on_rejected_reviews) rules.push('pull_request');
  if (bp.enable_status_check) rules.push('required_status_checks');
  if (bp.require_signed_commits) rules.push('required_signatures');
  if (!bp.enable_force_push) rules.push('non_fast_forward');
  rules.push('deletion');
  return rules;
};

// The newest status of each context of a commit, and the commit's combined state.
export const checksOf = ({ get, all, unlessNotFound }: GiteaApi) => {

  const commitChecks = (repo: string, sha: string): Check[] => {
    const statuses = all<GtStatus>(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, 'commit ref')}/statuses`);
    const newest = new Map<string, GtStatus>();
    for (const s of statuses) {
      const key = s.context || 'status';
      const prev = newest.get(key);
      if (!prev || (s.id ?? 0) > (prev.id ?? 0)) newest.set(key, s);
    }
    return [...newest.values()].map((s): Check => {
      const { state, conclusion } = normalizeStatus(s.status ?? s.state);
      return {
        name: s.context || 'status', workflow: null, state, conclusion, runId: null,
        startedAt: s.created_at ?? '', completedAt: state === 'completed' ? (s.updated_at ?? s.created_at ?? '') : '', url: s.target_url ?? '', by: null,
      };
    });
  };

  const combinedStatus = (repo: string, sha: string): CheckState =>
    combinedStateOf(unlessNotFound<GtCombinedStatus, GtCombinedStatus>({}, () => get<GtCombinedStatus>(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, 'commit ref')}/status`).data).state);

  return { commitChecks, combinedStatus };
};

export const giteaRules = (api: GiteaApi) => {
  const { get, all, unlessNotFound, getRepo } = api;

  const getProtections = (repo: string) => all<GtBranchProtection>(`/repos/${repoPath(repo)}/branch_protections`);

  const permissionOf = (repo: string, login: string): string => {
    const p = unlessNotFound<string, string>('none', () => get<{ permission?: string }>(`/repos/${repoPath(repo)}/collaborators/${safeSegment(login, 'login')}/permission`).data.permission ?? 'none');
    return p === 'owner' ? 'admin' : ['admin', 'write', 'read'].includes(p) ? p : 'none';
  };

  return {
    login: () => get<GtUser>('/user').data?.login ?? '',
    viewerPermission: (repo) => permOf(getRepo(repo).permissions) ?? '',
    permission: permissionOf,
    admins: (repo) => {
      const collaborators = all<GtUser>(`/repos/${repoPath(repo)}/collaborators`);
      const out: string[] = [];
      for (const u of collaborators) {
        if (u?.login && permissionOf(repo, u.login) === 'admin') out.push(u.login);
      }
      return out;
    },
    teamMembers: (org, team) => {
      const found = all<GtTeam>(`/orgs/${safeSegment(org, 'organization')}/teams`).find((t) => t.name.toLowerCase() === team.toLowerCase());
      if (!found) return [];
      return all<GtUser>(`/teams/${found.id}/members`).flatMap((u) => (u?.login ? [u.login] : []));
    },
    teamSlug: (_orgId, team) => get<GtTeam>(`/teams/${positiveId(team, 'team id')}`).data.name,
    ownerAccount: (repo) => {
      const owner = getRepo(repo).owner;
      const login = owner?.login ?? repo.split('/')[0] ?? '';
      const isOrg = owner?.type === 'Organization' || unlessNotFound(false, () => Boolean(get<{ id?: number }>(`/orgs/${safeSegment(login, 'owner')}`).data.id));
      return { type: isOrg ? 'Organization' : 'User', id: owner?.id ?? 0 };
    },
    // Gitea and Forgejo expose no rate-limit endpoint; HTTP 429 is propagated directly.
    rateLimits: () => ({ core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }),

    repository: (repo) => {
      const r = getRepo(repo);
      return { admin: Boolean(r.permissions?.admin), defaultBranch: r.default_branch ?? '' };
    },
    repositorySettings: () => ({}),
    ...giteaRuleChanges(api, (repo) => getProtections(repo).map((bp) => bp.rule_name || bp.branch_name || '')),
    isPublic: (repo) => getRepo(repo).private !== true,
    rulesets: (repo) => getProtections(repo).map((bp): Ruleset => ({
      target: 'branch', active: true, bypassed: false,
      include: [`refs/heads/${bp.rule_name || bp.branch_name || '*'}`], exclude: [], rules: rulesOfProtection(bp),
    })),
    // The branch protections that cover branch; a protected branch is never deleted.
    branchRules: (repo, branch) => {
      const r = noRules();
      for (const bp of getProtections(repo).filter((bp) => covers(bp.rule_name || bp.branch_name || '', branch))) {
        r.noDeletion = true;
        r.noForcePush ||= !bp.enable_force_push;
        r.signedCommits ||= bp.require_signed_commits === true;
        r.upToDate ||= bp.block_on_outdated_branch === true;
        r.approvals = Math.max(r.approvals, bp.required_approvals ?? 0);
        if (bp.enable_status_check) r.requiredChecks.push(...bp.status_check_contexts ?? []);
      }
      r.requiredChecks = [...new Set(r.requiredChecks)];
      return r;
    },

    ownerRepositories: (owner) => {
      const orgRepos = unlessNotFound<GtRepo[], null>(null, () => all<GtRepo>(`/orgs/${safeSegment(owner, 'owner')}/repos`));
      const repos = orgRepos ?? all<GtRepo>(`/users/${safeSegment(owner, 'owner')}/repos`);
      return repos.map((r): OwnedRepository => ({
        nameWithOwner: r.full_name, isArchived: Boolean(r.archived), isFork: Boolean(r.fork), viewerPermission: permOf(r.permissions),
      }));
    },

    commitChecks: checksOf(api).commitChecks,

  } satisfies Partial<RepositoryProvider>;
};
