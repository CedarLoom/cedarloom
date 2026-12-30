// The reads of Azure DevOps pull requests: lists, state, files, reviews, threads and the trigger events.
import { createHash } from 'node:crypto';
import { byAgent } from '@cedarloom/shared/thread';
import { UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import type { ListedPullRequest, OpenPullRequest, OpenPullRequests, Post, PullRequest, PullRequestRef, RepositoryProvider, ReviewComment, Thread } from '@cedarloom/contracts/tracker';
import { isNotFound } from '@cedarloom/providers/tracker/http';
import { PER_POLL, type PullEventItem, type PullEventKind, repositoryEvents } from '@cedarloom/providers/tracker/repository-events';
import { isCut, restOf, wholeDescription } from './description.mts';
import { azureLinks, originFromCwd } from './links.mts';
import { API_VERSION, type AzureApi, type AzureBuild, type AzurePr, type AzureThread, enc, identityLogin, isSystemComment, NIL_GUID, POSITIVE_INT, stripRef, targetOf, validateId, validateSha } from './repository-api.mts';
import { mapBuildResult } from './repository-reads.mts';
import { checksBlocking, checksOf, mapMergeState, mapReviewDecision, summarizeChecks } from './repository-rules.mts';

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

const RESOLVED_THREAD_STATUSES = new Set(['fixed', 'closed', 'wontfix', 'bydesign', '2', '3', '4', '5']);

function isResolvedThread(status?: string | number): boolean {
  if (status === undefined || status === null) return false;
  return RESOLVED_THREAD_STATUSES.has(String(status).toLowerCase());
}

export const azurePulls = (api: AzureApi, self: () => RepositoryProvider) => {
  const { reqJson, reqCachedJson, getRepoMeta, getPr, viewerId } = api;
  const prChecksFor = checksOf(api);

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

  const descriptionOf = (repo: string, pr: AzurePr): string => {
    const description = pr.description ?? '';
    const rest = isCut(description) ? restOf(pr, reqJson<{ value?: AzureThread[] }>('GET', `${targetOf(repo).gitApi}/pullrequests/${pr.pullRequestId}/threads?api-version=${API_VERSION}`).value ?? [], () => viewerId(repo)) : undefined;
    return rest ? wholeDescription(description, rest.content) : description;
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

  // Azure writes an identity's id with dashes and without.
  const idKey = (id: unknown) => String(id ?? '').replaceAll('-', '').toLowerCase();
  // The first comment of each system thread, with the thread's properties.
  const systemPosts = (repo: string, n: number, cached: boolean) =>
    (reqCachedJson<{ value?: AzureThread[] }>(`${targetOf(repo).gitApi}/pullrequests/${validateId(n, 'pull request')}/threads?api-version=${API_VERSION}`, cached).value ?? []).flatMap((th) => {
      const first = th.comments?.[0];
      return !th.isDeleted && first && isSystemComment(first) && first.publishedDate ? [{ text: first.content ?? '', at: first.publishedDate, properties: th.properties }] : [];
    });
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
        // Azure DevOps names no editor of it, so one changed since it was published counts as edited by an unknown account.
        const editors = c.publishedDate !== undefined && (c.lastContentUpdatedDate ?? c.lastUpdatedDate) === c.publishedDate ? [] : [UNKNOWN_EDITOR];
        posts.push({ author, association: 'NONE', body: c.content ?? '', at: c.publishedDate ?? th.publishedDate ?? '', url: `${url}#${c.id}`, editors, thread: String(th.id), bot: Boolean(c.author?.isContainer) || (author !== null && /\[bot\]$/i.test(author)), path: th.threadContext?.filePath?.replace(/^\/+/, '') ?? null, line: th.threadContext?.rightFileEnd?.line ?? th.threadContext?.rightFileStart?.line ?? th.threadContext?.leftFileStart?.line ?? null, commit: null });
      }
    }
    return posts.sort((a, b) => a.at.localeCompare(b.at));
  };

  return {
    triggerEvents: (...ask) => repositoryEvents(self, {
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
            id: b.id, attempt: 1, workflow: b.definition?.name ?? b.buildNumber ?? String(b.id), branch: b.triggerInfo?.['pr.sourceBranch'] ? stripRef(b.triggerInfo['pr.sourceBranch']) : b.sourceBranch && !b.sourceBranch.startsWith('refs/tags/') ? stripRef(b.sourceBranch) : null,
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
      // The author is matched here, so that read takes every page.
      if (author) qs.set('$top', '100');
      let items: AzurePr[] = []; let page: AzurePr[];
      do {
        if (author) qs.set('$skip', String(items.length));
        page = reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?${qs.toString()}`).value ?? [];
        items.push(...page);
      } while (author && page.length === 100 && items.length < 10_000);
      if (author) {
        const wanted = (author === '@me' ? self().login() : author).toLowerCase();
        items = items.filter((pr) => (identityLogin(pr.createdBy) ?? '').toLowerCase() === wanted);
      }
      items.sort((a, b) => (b.creationDate ?? '').localeCompare(a.creationDate ?? ''));
      if (limit !== undefined) items = items.slice(0, limit);
      return items.map((pr): PullRequestRef => {
        // Labels are a request of their own where the list holds none. A merged list can be long and its reader may want none, so it waits
        // until asked; every other list fails here, inside its caller's read.
        let labels = state === 'merged' ? undefined : labelsOfPr(repo, pr);
        return {
          number: pr.pullRequestId,
          title: pr.title ?? '',
          url: azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId }),
          headRefName: stripRef(pr.sourceRefName),
          headRefOid: pr.lastMergeSourceCommit?.commitId ?? '',
          isCrossRepository: Boolean(pr.forkSource),
          get labels() { return (labels ??= labelsOfPr(repo, pr)); },
          createdAt: pr.creationDate ?? '',
          closedAt: pr.closedDate ?? null,
        };
      });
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
        body: descriptionOf(repo, pr),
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

    commitVerifications: (repo, n) => self().pullRequestCommits(repo, n).map(() => 'false'),

    mergeQueue: (repo, n) => {
      targetOf(repo);
      validateId(n, 'pull request');
      return { required: false, queued: false, removed: null };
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

    reviews: (repo, n, cached) => {
      const pr = getPr(repo, n, cached);
      const url = azureLinks.webUrl(repo, { kind: 'pullRequest', number: pr.pullRequestId });
      const created = pr.closedDate ?? pr.creationDate ?? '';
      // A vote has no date of its own: a change request is dated by the newest vote update of its reviewer that asks for changes.
      const asked = (pr.reviewers ?? []).some((r) => r && !r.isContainer && (r.vote ?? 0) <= -5)
        ? systemPosts(repo, n, cached).filter((p) => p.properties?.['CodeReviewThreadType']?.$value === 'VoteUpdate' && Number(p.properties['CodeReviewVoteResult']?.$value) < 0) : [];
      return (pr.reviewers ?? []).flatMap((r): (Post & { state: string })[] => {
        if (!r || r.isContainer || !r.vote) return [];
        const state = r.vote >= 5 ? 'APPROVED' : r.vote <= -5 ? 'CHANGES_REQUESTED' : 'COMMENTED';
        const author = identityLogin(r);
        // A system comment's author is a service account; the voter is in the thread's properties.
        const at = (state === 'CHANGES_REQUESTED' && asked.filter((p) => idKey(p.properties?.['CodeReviewVotedByTfId']?.$value) === idKey(r.id)).map((p) => p.at).sort().at(-1)) || created;
        return [{ author, association: 'NONE', body: '', at, url, state, editors: [] }];
      });
    },

    reviewComments: (repo, n, cached) => threadPosts(repo, n, cached, true),
    // A general thread, on no file, holds the pull request's comments.
    pullRequestComments: (repo, n, cached) => threadPosts(repo, n, cached, false).map(({ author, association, body, at, url, editors, thread }) => ({ author, association, body, at, url, editors, thread })),
    pullRequestDraftedAt: (repo, n) => systemPosts(repo, n, true).filter((p) => /\bpull request\b.*\bdraft\b/i.test(p.text)).map((p) => p.at).sort().at(-1) ?? null,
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

    openPullRequests: (asks): (OpenPullRequests | null)[] =>
      asks.map(({ repo, list }) => {
        try {
          const t = targetOf(repo);
          const meta = getRepoMeta(repo);
          // Azure answers no other read of a disabled repository.
          if (meta.isDisabled) return { archived: true, count: null, prs: null, head: null };
          const branch = stripRef(meta.defaultBranch) || 'main';
          const headOid = self().branchHead(repo, branch);
          const head = headOid ? { oid: headOid, state: summarizeChecks(self().commitChecks(repo, headOid)) } : null;
          const active = reqJson<{ value?: AzurePr[] }>('GET', `${t.gitApi}/pullrequests?searchCriteria.status=active&$top=100&api-version=${API_VERSION}`).value ?? [];
          return { count: active.length, prs: list > 0 ? active.slice(0, list).map((pr) => toOpenPr(repo, pr)) : null, head };
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      }),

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

  } satisfies Partial<RepositoryProvider>;
};
