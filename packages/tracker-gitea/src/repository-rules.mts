// What decides a merge on Gitea and Forgejo: the checks of a commit, the reviews, the branch protections, and who may do what.
import { giteaRuleChanges } from './rule-changes.mts';
import { giteaBase } from '@cedarloom/contracts/origins';
import { rulePattern } from '@cedarloom/contracts/tracker-rules';
import { type Check, type CheckState, noRules, type OwnedRepository, type RepositoryProvider, type Ruleset, statusDetail } from '@cedarloom/contracts/tracker';
import { type GiteaApi, type GtBranchProtection, type GtCombinedStatus, type GtRepo, type GtReview, type GtStatus, type GtTagProtection, type GtTeam, type GtUser, isUnsupportedStatus, permOf, positiveId, repoPath, safeSegment } from './api.mts';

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

// Whether a protection lets those on its push allowlist push without a pull request.
const pushList = (bp: GtBranchProtection) => bp.enable_push === true && bp.enable_push_whitelist === true;
// A read the host keeps from the login, or an older server lacks.
const isRefused = (e: unknown) => isUnsupportedStatus(e) || (e as { status?: unknown }).status === 403;

const rulesOfProtection = (bp: GtBranchProtection): string[] => {
  const rules: string[] = [];
  if (bp.enable_push === false || bp.enable_push_whitelist || (bp.required_approvals ?? 0) > 0 || bp.block_on_rejected_reviews) rules.push('pull_request');
  if (bp.enable_status_check) rules.push('required_status_checks');
  if (bp.require_signed_commits) rules.push('required_signatures');
  if (!bp.enable_force_push) rules.push('non_fast_forward');
  rules.push('deletion');
  return rules;
};

// Whether a protected tag's pattern covers tag: a regex between slashes, else a glob whose wildcards run across a /, with [sets] and
// {a,b} (models/git/protected_tag.go); null for one this cannot run.
export function coversTag(pattern: string, tag: string): boolean | null {
  if (pattern.length >= 2 && pattern.startsWith('/') && pattern.endsWith('/')) return rulePattern(pattern.slice(1, -1))?.test(tag) ?? null;
  let depth = 0;
  const source = pattern.replace(/\\[^]|\[!?[^\]]+\]|\*+|[^]/g, (t) => {
    if (t.length > 1 && t[0] === '\\') return t.slice(1).replace(/[^\w]/, '\\$&');
    if (t[0] === '*') return '.*';
    if (t === '?') return '.';
    if (t.length > 1) return `[${t.slice(1, -1).replace(/^!/, '^').replace(/[\\[]/g, '\\$&')}]`;
    if (t === '{') { depth++; return '(?:'; }
    if (t === '}' && depth) { depth--; return ')'; }
    if (t === ',' && depth) return '|';
    return t.replace(/[.+^$(){}|[\]\\/]/g, '\\$&');
  });
  try { return new RegExp(`^(?:${source})$`, 's').test(tag); } catch { return null; }
}

// The newest status of each context of a commit, and the commit's combined state.
export const checksOf = ({ get, all, unlessNotFound }: GiteaApi) => {

  const newestStatuses = (repo: string, sha: string): GtStatus[] => {
    const statuses = all<GtStatus>(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, 'commit ref')}/statuses`);
    const newest = new Map<string, GtStatus>();
    for (const s of statuses) {
      const key = s.context || 'status';
      const prev = newest.get(key);
      if (!prev || (s.id ?? 0) > (prev.id ?? 0)) newest.set(key, s);
    }
    return [...newest.values()];
  };
  const checkOf = (s: GtStatus): Check => {
    const { state, conclusion } = normalizeStatus(s.status ?? s.state);
    return {
      name: s.context || 'status', workflow: null, state, conclusion, runId: null,
      startedAt: s.created_at ?? '', completedAt: state === 'completed' ? (s.updated_at ?? s.created_at ?? '') : '', url: s.target_url ?? '', by: null,
    };
  };
  const commitChecks = (repo: string, sha: string) => newestStatuses(repo, sha).map(checkOf);
  const checkDetails = (repo: string, sha: string) => newestStatuses(repo, sha).map((s) => statusDetail(checkOf(s), s.description));

  const combinedStatus = (repo: string, sha: string): CheckState =>
    combinedStateOf(unlessNotFound<GtCombinedStatus, GtCombinedStatus>({}, () => get<GtCombinedStatus>(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, 'commit ref')}/status`).data).state);

  return { commitChecks, checkDetails, combinedStatus };
};

export const giteaRules = (api: GiteaApi) => {
  const { get, all, unlessNotFound, getRepo } = api;

  const getProtections = (repo: string) => all<GtBranchProtection>(`/repos/${repoPath(repo)}/branch_protections`);

  // Both hosts show another account's access to a repository administrator alone (HTTP 403): to any other login nobody else counts as a writer.
  const permissionOf = (repo: string, login: string): string => {
    let p: string;
    try { p = get<{ permission?: string }>(`/repos/${repoPath(repo)}/collaborators/${safeSegment(login, 'login')}/permission`).data.permission ?? 'none'; } catch (e) {
      if (isRefused(e)) return 'none';
      throw e;
    }
    return p === 'owner' ? 'admin' : ['admin', 'write', 'read'].includes(p) ? p : 'none';
  };

  const login = () => get<GtUser>('/user').data?.login ?? '';
  // Whether me is on an allowlist, by name or in one of its teams; null where the login may not read those teams.
  const listed = (repo: string, me: string, users: string[] | null | undefined, teams: string[] | null | undefined): boolean | null => {
    if (users?.some((u) => u.toLowerCase() === me.toLowerCase())) return true;
    if (!teams?.length) return false;
    try {
      const names = teams.map((t) => t.toLowerCase()), found = all<GtTeam>(`/orgs/${safeSegment(repo.split('/')[0] ?? '', 'organization')}/teams`).filter((t) => names.includes(t.name.toLowerCase()));
      if (found.some((t) => all<GtUser>(`/teams/${t.id}/members`).some((u) => u?.login.toLowerCase() === me.toLowerCase()))) return true;
      return found.length === names.length ? false : null;
    } catch (e) { if (isRefused(e)) return null; throw e; }
  };
  const nameOf = (bp: GtBranchProtection) => bp.rule_name || bp.branch_name || '';
  // What the allowlists of a protection say of the login: barred from its merges, and what of them it may not read.
  const allowlists = (repo: string, bp: GtBranchProtection, me: () => string): Pick<Ruleset, 'barred' | 'unread'> => {
    const merges = bp.enable_merge_whitelist ? listed(repo, me(), bp.merge_whitelist_usernames, bp.merge_whitelist_teams) : true;
    const pushes = pushList(bp) ? listed(repo, me(), bp.push_whitelist_usernames, bp.push_whitelist_teams) : false;
    const unread = [...(merges === null ? ['merge'] : []), ...(pushes === null ? ['push'] : [])].map((list) => `whether the ${list} allowlist of ${nameOf(bp)} holds this login`);
    return { ...(merges === false ? { barred: true as const } : {}), ...(unread.length ? { unread } : {}) };
  };
  // The protected tags, each by its pattern and, where it covers it, the newest release's tag.
  const tagRulesets = (repo: string): Ruleset[] => {
    const none = { target: 'tag', active: false, bypassed: false, include: [], exclude: [], rules: [], unread: ['the protected tags'] };
    let found: GtTagProtection[] | null;
    // An answer without pages. An administrator alone may read it, and an older server has none.
    try { found = get<GtTagProtection[] | null>(`/repos/${repoPath(repo)}/tag_protections`).data; } catch (e) { if (isRefused(e)) return [none]; throw e; }
    if (!found?.length) return [];
    const tag = unlessNotFound(null, () => get<{ tag_name: string }>(`/repos/${repoPath(repo)}/releases/latest`).data.tag_name);
    return found.map((t): Ruleset => {
      const covers = tag === null ? false : coversTag(t.name_pattern, tag);
      if (covers === null) return none;
      // Who is on its allowlist may still make, move and delete the tag; with nobody on it, no one may.
      const open = Boolean(t.whitelist_usernames?.length || t.whitelist_teams?.length);
      return { target: 'tag', active: true, bypassed: false, include: [`refs/tags/${t.name_pattern}`, ...(covers ? [`refs/tags/${tag}`] : [])], exclude: [], rules: ['update', 'deletion', ...(open ? [] : ['creation'])] };
    });
  };

  return {
    login,
    account: (of) => {
      const user = get<GtUser>(of ? `/users/${safeSegment(of.login, 'login')}` : '/user').data;
      if (!user?.id) throw new Error('the host names no such account');
      return { host: giteaBase(api.flavor).url.host, id: String(user.id), login: user.login };
    },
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
      // A token without read:organization is refused the read for a user too (HTTP 403), so that counts as a user.
      const isOrg = () => {
        try { return Boolean(get<{ id?: number }>(`/orgs/${safeSegment(login, 'owner')}`).data.id); } catch (e) { if (isRefused(e)) return false; throw e; }
      };
      return { type: owner?.type === 'Organization' || isOrg() ? 'Organization' : 'User', id: owner?.id ?? 0 };
    },
    // Gitea and Forgejo expose no rate-limit endpoint; the shared client waits out a 429 (tracker/http.mts httpClient).
    rateLimits: () => ({ core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }),

    repository: (repo) => {
      const r = getRepo(repo);
      return { admin: Boolean(r.permissions?.admin), defaultBranch: r.default_branch ?? '' };
    },
    repositorySettings: () => ({}),
    ...giteaRuleChanges(api, (repo) => getProtections(repo).map(nameOf)),
    // A repository that is not private is read as far as its owner is: by all, or for a limited or private owner by signed-in accounts or its members.
    visibility: (repo) => {
      const { private: hidden, owner } = getRepo(repo);
      return hidden ? 'private' : (owner?.visibility ?? 'public') === 'public' ? 'public' : 'internal';
    },
    rulesets: (repo) => {
      let me: string | undefined;
      return [
        ...getProtections(repo).map((bp): Ruleset => ({
          target: 'branch', active: true, bypassed: false,
          include: [`refs/heads/${nameOf(bp) || '*'}`], exclude: [], rules: rulesOfProtection(bp), ...allowlists(repo, bp, () => (me ??= login())),
        })),
        ...tagRulesets(repo),
      ];
    },
    // The branch protections that cover branch; a protected branch is never deleted. Who is on the push allowlist pushes past the rules of a
    // pull request, and an administrator merges past them where the protection does not hold them to it.
    branchRules: (repo, branch) => {
      const r = noRules(), found = getProtections(repo).filter((bp) => covers(nameOf(bp), branch));
      for (const bp of found) {
        r.noDeletion = true;
        r.noForcePush ||= !bp.enable_force_push;
        r.signedCommits ||= bp.require_signed_commits === true;
        r.upToDate ||= bp.block_on_outdated_branch === true;
        r.approvals = Math.max(r.approvals, bp.required_approvals ?? 0);
        if (bp.enable_status_check) r.requiredChecks.push(...bp.status_check_contexts ?? []);
      }
      r.requiredChecks = [...new Set(r.requiredChecks)];
      const onMerge = (['requiredChecks', 'upToDate', 'approvals'] as const).filter((rule) => (rule === 'requiredChecks' ? r[rule].length > 0 : Boolean(r[rule])));
      const lists = found.filter(pushList), loose = found.filter((bp) => !bp.block_admin_merge_override && !bp.apply_to_admins);
      const me = lists.length ? login() : '';
      const pushes = lists.filter((bp) => listed(repo, me, bp.push_whitelist_usernames, bp.push_whitelist_teams) === true).map((bp) => `the push allowlist of ${nameOf(bp)}`);
      const merges = onMerge.length && loose.length && getRepo(repo).permissions?.admin ? loose.map((bp) => `the merge rules of ${nameOf(bp)}, as an administrator`) : [];
      r.bypassed = [...pushes, ...merges];
      if (r.bypassed.length) r.bypassable = onMerge;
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
    checkDetails: checksOf(api).checkDetails,

  } satisfies Partial<RepositoryProvider>;
};
