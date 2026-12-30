// The reads of Gitea and Forgejo pull requests: lists, state, files, reviews, threads and the trigger events.
import { AGENT_LINE } from '@cedarloom/shared/thread';
import { isGiteaName } from '@cedarloom/contracts/origins';
import { after } from '@cedarloom/contracts/trigger-events';
import { UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import type { ListedPullRequest, OpenPullRequest, PullRequest, PullRequestRef, RepositoryProvider, Thread } from '@cedarloom/contracts/tracker';
import { PER_POLL, type PullEventItem, type RunItem, repositoryEvents } from '@cedarloom/providers/tracker/repository-events';
import { DRAFT_TITLE, editorsOf, type GiteaApi, type GtBranch, type GtCommit, type GtForgejoRun, type GtPr, type GtPrFile, type GtReviewComment, type GtTimeline, type GtUser, headBranch, isBotLogin, positiveId, repoPath, safePath } from './api.mts';
import { linksOf } from './links.mts';
import { originFromCwd } from '@cedarloom/providers/tracker/origin';
import { rawRunsOf, runBranch, runConclusionOf, workflowFile } from './repository-reads.mts';
import { checksOf, reviewDecisionOf, reviewStateOf } from './repository-rules.mts';

// A review comment's thread, which Gitea does not name: the comments at one place of one diff hunk.
const threadKey = (c: GtReviewComment) => `${c.path ?? ''}\0${c.original_position ?? c.position ?? 0}\0${c.diff_hunk ?? ''}`;

// How long the host gets to test a merge after the head or the base moved; until then it answers mergeable false.
// shortcut: 5 minutes; raise it once a host's merge test queue lags longer.
const TESTED_MS = 5 * 60_000;
// Gitea tests a pull request this long untouched only once someone opens it (DELAY_CHECK_FOR_INACTIVE_DAYS, default 7), so until then its
// mergeable false says nothing.
const GITEA_DELAYS_MS = 7 * 86_400_000;

// The commit date of a base tip.
type BaseAt = (sha: string) => string | undefined;

const isCrossRepo = (pr: GtPr): boolean => {
  const head = pr.head?.repo?.full_name?.toLowerCase();
  const base = pr.base?.repo?.full_name?.toLowerCase();
  return Boolean(head && base && head !== base);
};

export const giteaPulls = (api: GiteaApi, self: () => RepositoryProvider) => {
  const { flavor, get, all, unlessNotFound, getRepo, getPr, getReviews } = api;
  const links = linksOf(flavor);
  const rawRuns = rawRunsOf(api);
  const { commitChecks, combinedStatus } = checksOf(api);

  const openPrShape = (repo: string, pr: GtPr, baseAt: BaseAt): OpenPullRequest => {
    const reviews = getReviews(repo, pr.number);
    const decision = reviewDecisionOf(reviews);
    const headSha = pr.head?.sha ?? '';
    const checks = headSha ? commitChecks(repo, headSha) : [];
    return {
      number: pr.number, url: pr.html_url || links.webUrl(repo, { kind: 'pullRequest', number: pr.number }), title: pr.title,
      headRefName: headBranch(pr), headRefOid: headSha, baseRefName: pr.base?.ref ?? '',
      isDraft: Boolean(pr.draft), isCrossRepository: isCrossRepo(pr), labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
      ...mergeStateOf(repo, pr, decision, baseAt), checks, createdAt: pr.created_at, updatedAt: pr.updated_at,
      reviewDecision: decision, author: pr.user?.login ? { login: pr.user.login } : null,
    };
  };

  const refOf = (repo: string) => (pr: GtPr): PullRequestRef => ({
    number: pr.number, title: pr.title, url: pr.html_url || links.webUrl(repo, { kind: 'pullRequest', number: pr.number }), headRefName: headBranch(pr), headRefOid: pr.head?.sha ?? '',
    isCrossRepository: isCrossRepo(pr), labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
    createdAt: pr.created_at, closedAt: pr.closed_at ?? pr.merged_at ?? null,
  });

  // Neither host says how an author is tied to the repository: anyone but the owner is a COLLABORATOR, who counts only once the host
  // confirms their write access (precheck.mts trusts).
  const associationOf = (repo: string, login: string | undefined): string => {
    if (!login) return 'NONE';
    return login.toLowerCase() === repo.split('/')[0]?.toLowerCase() ? 'OWNER' : 'COLLABORATOR';
  };

  // The pull requests updated since the cursor, newest first, at most PER_POLL.
  const updatedPulls = (repo: string, since: string) => all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 50).filter((pr) => after(pr.updated_at, since)).slice(0, PER_POLL);
  const drafted = (title: string | undefined) => DRAFT_TITLE.test(title ?? '');

  // Whether a pull request, no draft, that the host gives as not mergeable conflicts: its mergeable is false while it tests the
  // merge too. Gitea's single pull request names the conflict (mergeable_state dirty); where the host does not, one whose head and
  // base rested TESTED_MS counts, as does one whose merge test failed, which the host tells apart from a conflict nowhere.
  // shortcut: the base rested by its tip's committer date, so a push of older commits counts as rested; read the push time once the
  // host gives one.
  const conflicts = (repo: string, pr: GtPr, baseAt: BaseAt): boolean => {
    if (flavor === 'gitea') {
      const state = unlessNotFound(undefined, () => getPr(repo, pr.number).mergeable_state);
      if (state !== undefined) return state === 'dirty';
    }
    if (!pr.base?.sha) return false;
    const idle = Date.now() - Date.parse(pr.updated_at);
    if (idle < TESTED_MS || (flavor === 'gitea' && idle >= GITEA_DELAYS_MS)) return false;
    const at = baseAt(pr.base.sha);
    return at !== undefined && Date.now() - Date.parse(at) >= TESTED_MS;
  };
  // The commit dates of a repository's base tips, each read once.
  const baseDates = (repo: string): BaseAt => {
    const dates = new Map<string, string | undefined>();
    return (sha) => {
      if (!dates.has(sha)) dates.set(sha, unlessNotFound(undefined, () => self().commitDate(repo, sha)));
      return dates.get(sha);
    };
  };
  const mergeStateOf = (repo: string, pr: GtPr, decision: string, baseAt: BaseAt) => {
    const mergeable = pr.mergeable === true ? 'MERGEABLE' : pr.mergeable === false && pr.state === 'open' && !pr.draft && conflicts(repo, pr, baseAt) ? 'CONFLICTING' : 'UNKNOWN';
    const mergeStateStatus = pr.draft ? 'DRAFT' : mergeable === 'CONFLICTING' ? 'DIRTY' : mergeable === 'UNKNOWN' ? 'UNKNOWN' : decision === 'CHANGES_REQUESTED' ? 'BLOCKED' : 'CLEAN';
    return { mergeable, mergeStateStatus };
  };
  // The open pull requests, newest first: with checks, those of the PER_POLL newest updated; without, whether each that is no draft and
  // not mergeable conflicts: on Gitea, which costs a request each, the PER_POLL newest updated of them; a base tip is read once.
  const openItems = (repo: string, checks: boolean) => {
    const baseAt = baseDates(repo);
    let asked = 0;
    return all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`, 100).map((pr, i) => ({
      number: pr.number, title: pr.title, url: pr.html_url, base: pr.base?.ref ?? '', labels: (pr.labels ?? []).map((l) => l.name), head: pr.head?.sha ?? '', updated: pr.updated_at,
      conflicted: !checks && pr.mergeable === false && !pr.draft && (flavor !== 'gitea' || asked++ < PER_POLL) && conflicts(repo, pr, baseAt),
      checks: checks && pr.head?.sha && i < PER_POLL ? commitChecks(repo, pr.head.sha) : null,
    }));
  };

  const completedRuns = (repo: string): RunItem[] => rawRuns(repo, '?status=completed', 100).map((r) => ({
    id: r.id, attempt: r.run_attempt ?? 1, workflow: workflowFile(r), branch: r.head_branch ?? null,
    conclusion: runConclusionOf(r.status, r.conclusion)?.replaceAll('_', '-') ?? null, at: r.updated_at ?? r.created_at ?? '', url: r.html_url || links.webUrl(repo, { kind: 'run', number: r.id }),
    number: r.run_number ?? r.id, fork: (r.head_repository?.full_name ?? repo) !== (r.repository?.full_name ?? repo),
  }));
  // Forgejo numbers no attempts: a rerun stops at another time, which stands for its attempt.
  // shortcut: the 50 newest started runs; a run that ends after 50 later ones started is missed.
  const forgejoRuns = (repo: string): RunItem[] => rawRuns<GtForgejoRun>(repo, '?status=success&status=failure&status=cancelled&status=skipped&limit=50&page=1').map((r) => ({
    id: r.id, attempt: Math.floor(Date.parse(r.stopped ?? '') / 1000) || 1, workflow: r.workflow_id, branch: runBranch(r), conclusion: r.status,
    at: r.stopped ?? r.updated, url: r.html_url, number: r.index_in_repo, fork: Boolean(r.is_fork_pull_request),
  }));

  return {
    triggerEvents: (...ask) => repositoryEvents(self, {
      pulls: (repo) => all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 100).map((pr) => ({
        number: pr.number, title: pr.title, url: pr.html_url, base: pr.base?.ref ?? '', author: pr.user?.login ?? null, labels: (pr.labels ?? []).map((l) => l.name),
        created: pr.created_at, closed: pr.closed_at ?? null, merged: pr.merged ? pr.merged_at ?? pr.closed_at ?? null : null,
      })),
      open: (repo, _since, checks) => openItems(repo, checks),
      // Each recently updated pull request's timeline (a draft's title made ready, a review request) and reviews.
      pullEvents: (repo, since, event) => updatedPulls(repo, since).flatMap((pr): PullEventItem[] => {
        const item = { number: pr.number, title: pr.title, url: pr.html_url, base: pr.base?.ref ?? '', labels: (pr.labels ?? []).map((l) => l.name) };
        if (event === 'pr.reviewed') {
          return getReviews(repo, pr.number).flatMap((r) => {
            const state = reviewStateOf(r);
            return r.submitted_at && ['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED'].includes(state) ? [{ ...item, key: `review:${r.id}`, at: r.submitted_at, url: r.html_url || pr.html_url, reviewer: null, state: state.toLowerCase().replace('_', '-') }] : [];
          });
        }
        return unlessNotFound<GtTimeline[], GtTimeline[]>([], () => all<GtTimeline>(`/repos/${repoPath(repo)}/issues/${pr.number}/timeline?since=${encodeURIComponent(since)}`, 50)).flatMap((e): PullEventItem[] => {
          const at = e.created_at ?? '';
          if (event === 'pr.ready') return e.type === 'change_title' && drafted(e.old_title) && !drafted(e.new_title) ? [{ ...item, key: `ready:${e.id}`, at, reviewer: null, state: null }] : [];
          const reviewer = e.assignee?.login ?? e.assignee_team?.name;
          return e.type === 'review_request' && !e.removed_assignee && reviewer ? [{ ...item, key: `review-requested:${e.id}`, at, reviewer, state: null }] : [];
        });
      }),
      releases: (repo) => all<{ id: number; tag_name: string; name?: string | null; html_url: string; draft?: boolean; published_at?: string | null }>(`/repos/${repoPath(repo)}/releases?draft=false`, 100).map((r) => ({
        id: r.id, title: r.name || r.tag_name, url: r.html_url, at: r.draft ? null : r.published_at ?? null,
      })),
      runs: flavor === 'forgejo' ? forgejoRuns : completedRuns,
    }, flavor === 'forgejo' ? 'Forgejo' : 'Gitea')(...ask),
    pullRequests: (repo, { state, head, author, limit = 30 }) => {
      let targetAuthor = author;
      if (targetAuthor === '@me') {
        const self = get<GtUser>('/user').data?.login;
        if (!self) return [];
        targetAuthor = self;
      }
      const apiState = state === 'merged' ? 'closed' : state;
      const wanted = (pr: GtPr) => (state !== 'merged' || Boolean(pr.merged))
        && (head === undefined || headBranch(pr) === head)
        && (targetAuthor === undefined || pr.user?.login?.toLowerCase() === targetAuthor.toLowerCase());
      return all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=${apiState}&sort=recentupdate`, limit, state === 'merged' || head || targetAuthor ? wanted : undefined).map(refOf(repo));
    },
    openPullRequestList: (repo, limit) => {
      const baseAt = baseDates(repo);
      return all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`, limit).map((pr): ListedPullRequest => {
        const files = all<GtPrFile>(`/repos/${repoPath(repo)}/pulls/${pr.number}/files`, 100).map((f) => ({ path: f.filename }));
        return { ...openPrShape(repo, pr, baseAt), files, changedFiles: pr.changed_files ?? files.length };
      });
    },
    pullRequest: (repo, n): PullRequest => {
      const pr = getPr(repo, n);
      const decision = pr.state === 'open' ? reviewDecisionOf(getReviews(repo, n)) : '';
      const { mergeStateStatus } = mergeStateOf(repo, pr, decision, baseDates(repo));
      return {
        number: pr.number, title: pr.title, url: pr.html_url || links.webUrl(repo, { kind: 'pullRequest', number: pr.number }), state: pr.merged ? 'MERGED' : pr.state === 'closed' ? 'CLOSED' : 'OPEN',
        author: pr.user?.login ? { login: pr.user.login } : null, body: pr.body ?? '',
        headRefName: headBranch(pr), headRefOid: pr.head?.sha ?? '', baseRefName: pr.base?.ref ?? '',
        isDraft: Boolean(pr.draft), isCrossRepository: isCrossRepo(pr), labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
        mergeStateStatus, reviewDecision: decision, autoMerge: false, createdAt: pr.created_at, closedAt: pr.closed_at ?? pr.merged_at ?? null,
        mergedAt: pr.merged_at ?? null, mergeCommit: pr.merged ? (pr.merge_commit_sha ?? null) : null,
      };
    },
    // Gitea lists PR commits newest first; contract requires oldest first.
    pullRequestCommits: (repo, n) => all<GtCommit>(`/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/commits`).map((c) => c.sha).toReversed(),
    closingIssues: (repo, n) => {
      const num = positiveId(n, 'pull request number');
      const found = new Map<string, { repo: string; number: number }>();
      const timeline = unlessNotFound<GtTimeline[], GtTimeline[]>([], () => all<GtTimeline>(`/repos/${repoPath(repo)}/issues/${num}/timeline`));
      for (const e of timeline) {
        if (e.type === 'issue_ref' && e.ref_action === 'closes' && e.ref_issue?.number && !e.ref_issue.pull_request) {
          const targetRepo = e.ref_issue.repository?.full_name ?? repo;
          if (isGiteaName(targetRepo) && Number.isSafeInteger(e.ref_issue.number) && e.ref_issue.number > 0) {
            found.set(`${targetRepo.toLowerCase()}#${e.ref_issue.number}`, { repo: targetRepo, number: e.ref_issue.number });
          }
        }
      }
      const body = getPr(repo, n).body ?? '';
      for (const m of body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+))?#([1-9]\d*)\b/gi)) {
        const targetRepo = m[1] || repo;
        const issueNum = Number(m[2]);
        if (isGiteaName(targetRepo) && Number.isSafeInteger(issueNum) && issueNum > 0) {
          found.set(`${targetRepo.toLowerCase()}#${issueNum}`, { repo: targetRepo, number: issueNum });
        }
      }
      return [...found.values()];
    },
    pullRequestState: (repo, n) => {
      const pr = getPr(repo, n);
      return { state: pr.state === 'closed' || pr.merged ? 'closed' : 'open', merged: Boolean(pr.merged) };
    },
    // Both hosts fill merge_commit_sha only once the pull request merged.
    testMerge: (repo, n) => ({ head: getPr(repo, n).head?.sha ?? '', merge: null }),
    pullRequestFiles: (repo, n) => all<GtPrFile>(`/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/files`).flatMap((f) => (f.previous_filename && f.previous_filename !== f.filename ? [f.filename, f.previous_filename] : [f.filename])),
    commitVerifications: (repo, n) => all<GtCommit>(`/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/commits`).map((c) => String(Boolean(c.commit?.verification?.verified))).toReversed(),

    mergeQueue: () => ({ required: false, queued: false, removed: null }),

    pullRequestChecks: (n, repo) => {
      const own = repo ?? originFromCwd(links);
      const pr = getPr(own, n);
      return pr.head?.sha ? commitChecks(own, pr.head.sha) : [];
    },

    requestedReviewers: (repo, n) => {
      const pr = getPr(repo, n);
      return {
        users: (pr.requested_reviewers ?? []).flatMap((u) => (u?.login ? [u.login] : [])),
        teams: (pr.requested_reviewers_teams ?? []).flatMap((t) => (t.slug || t.name ? [t.slug || t.name!] : [])),
      };
    },
    reviewersAt: (repo, n, head) => {
      const logins = new Set<string>();
      for (const r of getReviews(repo, n)) {
        const login = r.user?.login;
        if (!login) continue;
        const st = reviewStateOf(r);
        if ((st === 'CHANGES_REQUESTED' || st === 'APPROVED') && r.commit_id === head) logins.add(login);
      }
      return [...logins];
    },

    // A review's own times do not move with its text; its entry in the timeline, a comment, does.
    reviews: (repo, n) => {
      const found = getReviews(repo, n);
      const entries = new Map((found.some((r) => r.body) ? all<GtTimeline>(`/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/timeline`) : []).flatMap((e) => (e.type === 'review' && e.review_id && e.created_at ? [[e.review_id, editorsOf({ created_at: e.created_at, ...(e.updated_at ? { updated_at: e.updated_at } : {}) })] as const] : [])));
      return found.map((r) => ({
        author: r.user?.login ?? null, association: associationOf(repo, r.user?.login), body: r.body ?? '', editors: r.body ? entries.get(r.id) ?? [UNKNOWN_EDITOR] : [],
        at: r.submitted_at ?? '', url: r.html_url || links.webUrl(repo, { kind: 'pullRequest', number: n }), state: reviewStateOf(r),
      }));
    },
    // Gitea and Forgejo number a pull request as an issue, so its comments and timeline are the issue's of its number.
    pullRequestComments: (repo, n) => all<{ user?: { login: string } | null; body: string; created_at: string; updated_at?: string; html_url: string }>(`/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/comments`)
      .map((c) => ({ author: c.user?.login ?? null, association: associationOf(repo, c.user?.login), body: c.body, at: c.created_at, url: c.html_url, editors: editorsOf(c) }))
      .sort((a, b) => a.at.localeCompare(b.at)),
    // A label event's body is 1 for an addition.
    pullRequestLabelEvents: (repo, n) => all<{ type: string; body: string; label?: { name: string } | null; created_at: string; user?: { login?: string } | null }>(`/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/timeline`)
      .flatMap((e) => (e.type === 'label' && e.label?.name ? [{ event: e.body === '1' ? 'labeled' as const : 'unlabeled' as const, label: e.label.name, at: e.created_at, by: e.user?.login ?? null }] : []))
      .sort((a, b) => a.at.localeCompare(b.at)),
    pullRequestDraftedAt: (repo, n) => all<GtTimeline>(`/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/timeline`)
      .filter((e) => e.type === 'change_title' && !drafted(e.old_title) && drafted(e.new_title)).map((e) => e.created_at ?? '').sort().at(-1) ?? null,
    reviewComments: (repo, n) => {
      const num = positiveId(n, 'pull request number');
      const rp = repoPath(repo);
      const comments = getReviews(repo, n).flatMap((r) => all<GtReviewComment>(`/repos/${rp}/pulls/${num}/reviews/${r.id}/comments`));
      // Each thread by its opening comment, the lowest id, as unresolvedThreads names it.
      const opening = new Map<string, number>();
      for (const c of comments) opening.set(threadKey(c), Math.min(opening.get(threadKey(c)) ?? c.id, c.id));
      return comments.map((c) => ({
        author: c.user?.login ?? null, association: associationOf(repo, c.user?.login), body: c.body,
        at: c.created_at, url: c.html_url || links.webUrl(repo, { kind: 'pullRequest', number: n }), thread: String(opening.get(threadKey(c))),
        editors: editorsOf(c), bot: isBotLogin(c.user?.login), path: c.path ?? null, line: c.position || c.original_position || null, commit: c.commit_id || null,
      }));
    },
    unresolvedThreads: (repo, n) => {
      const own = repo ?? originFromCwd(links);
      const num = positiveId(n, 'pull request number');
      const rp = repoPath(own);
      const pr = getPr(own, n);
      const prHead = pr.head?.sha ?? '';
      const comments = getReviews(own, n).flatMap((r) => all<GtReviewComment>(`/repos/${rp}/pulls/${num}/reviews/${r.id}/comments`));
      const groups = new Map<string, GtReviewComment[]>();
      for (const c of comments) {
        const key = threadKey(c);
        const list = groups.get(key) ?? [];
        list.push(c);
        groups.set(key, list);
      }
      const threads: Thread[] = [];
      for (const group of groups.values()) {
        group.sort((a, b) => a.id - b.id);
        if (group.some((c) => c.resolver != null)) continue;
        const first = group[0]!;
        const last = group.at(-1)!;
        const answered = group.length > 1 && last.body.split('\n').some((line) => line.trim() === AGENT_LINE);
        threads.push({
          id: `${flavor}:${own}#${first.id}`,
          comment: String(first.id),
          bot: isBotLogin(first.user?.login),
          author: first.user?.login ?? null,
          path: first.path ?? '',
          line: first.position || first.original_position || null,
          ...(!first.position && first.original_position ? { left: true as const } : {}),
          outdated: first.position === 0 || (Boolean(first.commit_id) && Boolean(prHead) && first.commit_id !== prHead),
          url: first.html_url || links.webUrl(own, { kind: 'pullRequest', number: Number(num) }),
          body: first.body,
          answeredBy: answered ? (last.user?.login ?? null) : null,
        });
      }
      return threads;
    },

    openPullRequests: (asks) => asks.map(({ repo, list }) => unlessNotFound(null, () => {
      const r = getRepo(repo);
      const tip = !r.empty && r.default_branch ? unlessNotFound(null, () => get<GtBranch>(`/repos/${repoPath(repo)}/branches/${safePath(r.default_branch!, 'branch')}`).data.commit.id) : null;
      const prs = all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`), baseAt = baseDates(repo);
      return {
        ...(r.archived && { archived: true as const }),
        count: prs.length,
        prs: list > 0 ? prs.slice(0, list).map((pr) => openPrShape(repo, pr, baseAt)) : null,
        head: tip ? { oid: tip, state: combinedStatus(repo, tip) } : null,
      };
    })),

    recentPullRequestChecks: (repo) => all<GtPr>(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 20)
      .filter((pr) => (pr.state === 'open' || pr.merged) && pr.head?.sha)
      .flatMap((pr) => commitChecks(repo, pr.head!.sha!)),

    headFiles: (repo, numbers) => numbers.flatMap((number) => unlessNotFound([], () => [{
      number,
      head: getPr(repo, number).head?.sha ?? '',
      files: all<GtPrFile>(`/repos/${repoPath(repo)}/pulls/${positiveId(number, 'pull request number')}/files`, 100).map((f) => f.filename),
    }])),
    pullRequestDigest: (repo, numbers) => JSON.stringify(numbers.map((n) => unlessNotFound(null, () => {
      const pr = getPr(repo, n);
      const head = pr.head?.sha ?? '';
      return [head, pr.state, Boolean(pr.draft), pr.mergeable ?? null, pr.updated_at, head ? commitChecks(repo, head).map((c) => `${c.name}:${c.state}:${c.conclusion ?? ''}`) : []];
    }))),

  } satisfies Partial<RepositoryProvider>;
};
