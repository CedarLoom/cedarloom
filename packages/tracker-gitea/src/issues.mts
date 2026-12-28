// The Gitea and Forgejo issue provider (packages/contracts/src/tracker.mts), over the shared REST API v1 (/api/v1).
// One implementation serves both provider names (`gitea` and `forgejo`).
import { giteaBase } from '@cedarloom/contracts/origins';
import type { Run } from '@cedarloom/contracts/tracker';
import type { Blocker, ClosingPullRequest, IssueEvent, IssueInventory, IssueProvider, LabelHistory, ListedIssue, Post, SolvedIssue, SolvedPullRequest } from '@cedarloom/contracts/tracker';
import { issueMatch, trackerEvents } from '@cedarloom/providers/tracker/issue-events';
import { questionReadOf } from '@cedarloom/providers/tracker/question-read';
import { type Editor, UNNAMED_WRITER } from '@cedarloom/contracts/tracker';
import { type EtagCache, firstErrorLine, httpError, httpRunner, isNotFound, nextLink, parseSearch, pathBelow } from '@cedarloom/providers/tracker/http';
import { editorsOf, giteaAccess, giteaHttp, isBotLogin, permOf, repoPath } from './api.mts';

type GiteaUser = { login?: string; is_admin?: boolean } | null;
type GiteaLabel = { id: number; name: string; color?: string; description?: string };
type GiteaIssue = {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  state: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at?: string | null;
  user?: GiteaUser;
  assignees?: GiteaUser[];
  labels?: GiteaLabel[];
  milestone?: { id: number; title: string } | null;
  pull_request?: unknown;
  repository?: { full_name?: string } | null;
  // Counts the edits of the body since the server ran Gitea 1.23; Gitea 1.26 and later give it, Forgejo does not.
  content_version?: number;
};
type GiteaComment = { id: number; body: string; html_url: string; created_at: string; updated_at?: string; user?: GiteaUser };
type GiteaTimelineEvent = {
  id: number;
  type: string;
  body?: string;
  created_at: string;
  user?: GiteaUser;
  assignee?: GiteaUser;
  removed_assignee?: boolean;
  label?: GiteaLabel | null;
  ref_action?: string;
  ref_issue?: { number?: number; state?: string; pull_request?: unknown; repository?: { full_name?: string } | null } | null;
};
type GiteaPr = {
  number: number;
  title?: string;
  state: string;
  merged?: boolean;
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  html_url?: string;
  changed_files?: number;
  head?: { ref?: string; sha?: string; repo?: { full_name?: string } | null } | null;
  base?: { sha?: string; repo?: { full_name?: string } | null } | null;
};
type GiteaPrFile = { filename: string; status: string };

// The release of Gitea 1.26, the first to give content_version: an issue from before it may have body edits the counter does not hold.
const COUNTED = Date.parse('2026-04-18T00:00:00Z');
const stateOf = (state: string) => (state.toLowerCase() === 'closed' ? 'CLOSED' : 'OPEN');
// The most issues of an update window Gitea's list is read for, ten pages.
const WINDOW = 500;
// Do not trust user.is_admin or unverified commenters as repository MEMBER/OWNER (fail closed for cross-host trust checks).
const associationOf = (user: GiteaUser | undefined, repo: string) => {
  if (!user?.login) return 'NONE';
  const [owner = ''] = repo.split('/');
  return owner && user.login.toLowerCase() === owner.toLowerCase() ? 'OWNER' : 'NONE';
};

// Parses a blocker reference ("owner/repo#n" or "n") into Gitea/Forgejo IssueMeta fields.
function parseIssueMeta(fallbackRepo: string, id: string): { owner: string; repo: string; index: number } {
  const hash = id.indexOf('#');
  const repoPath = hash >= 0 ? id.slice(0, hash) : fallbackRepo;
  const index = Number(hash >= 0 ? id.slice(hash + 1) : id);
  const [owner = '', repo = ''] = repoPath.split('/');
  if (!owner || !repo || !Number.isSafeInteger(index) || index < 1) throw new Error(`Invalid Gitea/Forgejo issue id: ${id}`);
  return { owner, repo, index };
}

// Converts Gitea/Forgejo timeline entries into chronological IssueEvents.
function timelineEvents(entries: GiteaTimelineEvent[]): IssueEvent[] {
  const events: IssueEvent[] = [];
  for (const e of entries) {
    const actor = e.user?.login ?? null;
    if (e.type === 'label' && e.label?.name) {
      events.push({ event: e.body === '1' ? 'labeled' : 'unlabeled', label: e.label.name, actor, at: e.created_at });
    } else if (e.type === 'close' || e.type === 'close_pull') {
      events.push({ event: 'closed', label: null, actor, at: e.created_at });
    } else if (e.type === 'reopen') {
      events.push({ event: 'reopened', label: null, actor, at: e.created_at });
    } else if (e.type === 'assignees' && !e.removed_assignee && e.assignee?.login) {
      events.push({ event: 'assigned', label: null, actor, at: e.created_at, to: e.assignee.login });
    }
  }
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

// Module-level ETag cache so repeated hosted() calls share conditional GET state across watcher polls.
const etags: EtagCache = new Map();

export const giteaIssues = (run: Run = httpRunner(), flavor: 'gitea' | 'forgejo' = 'gitea'): IssueProvider => {
  const access = giteaAccess(flavor);
  const http = giteaHttp(run, flavor, { etags });
  const getJson = <T,>(path: string, cached = false): T => http.get<T>(path, { cached });
  const getPages = http.pages;

  // The accounts that changed an issue's title or body: its timeline names who renamed it, and a counted body edit is an unnamed account's.
  // Both hosts refuse an edit (HTTP 403) by any but the author and accounts with write access to the issues.
  // shortcut: a server that first ran Gitea 1.23 after COUNTED counts no body edit from before that, until Gitea names a body's editors.
  const textEditors = (repo: string, i: GiteaIssue): Editor[] => {
    if (i.content_version === undefined || Date.parse(i.created_at) < COUNTED) return editorsOf(i).map(() => UNNAMED_WRITER);
    const renames = getPages<GiteaTimelineEvent>(`/repos/${repoPath(repo)}/issues/${i.number}/timeline?limit=50`).filter((e) => e.type === 'change_title');
    return [...(i.content_version > 0 ? [UNNAMED_WRITER] : []), ...renames.map((e) => ({ author: e.user?.login ?? null, association: 'NONE' }))];
  };

  const ensureLabelIds = (repo: string, names: string[], createMissing: boolean): number[] => {
    if (!names.length) return [];
    const rp = repoPath(repo);
    const existing = getPages<GiteaLabel>(`/repos/${rp}/labels?limit=50`);
    const byLower = new Map(existing.map((l) => [l.name.toLowerCase(), l.id]));
    const ids: number[] = [];
    for (const name of names) {
      const id = byLower.get(name.toLowerCase());
      if (id !== undefined) {
        ids.push(id);
        continue;
      }
      if (!createMissing) continue;
      const { data } = http.send<GiteaLabel>('POST', `/repos/${rp}/labels`, { body: { name, color: '#428bca', description: '' } });
      byLower.set(name.toLowerCase(), data.id);
      ids.push(data.id);
    }
    return ids;
  };

  const closingPrRefs = (repo: string, n: number): { repo: string; number: number }[] => {
    const rp = repoPath(repo);
    const timeline = getPages<GiteaTimelineEvent>(`/repos/${rp}/issues/${n}/timeline?limit=50`);
    const seen = new Set<string>();
    const out: { repo: string; number: number }[] = [];
    for (const e of timeline) {
      const refNum = e.ref_issue?.number;
      const isClosing = e.type === 'close_pull' || (e.ref_issue?.pull_request != null && /^(close|closes)$/i.test(e.ref_action ?? ''));
      if (isClosing && typeof refNum === 'number') {
        const prRepo = e.ref_issue?.repository?.full_name ?? repo;
        const key = `${prRepo}#${refNum}`;
        if (!seen.has(key)) { seen.add(key); out.push({ repo: prRepo, number: refNum }); }
      }
    }
    return out;
  };

  const closingPrs = (repo: string, n: number): ClosingPullRequest[] => {
    const out: ClosingPullRequest[] = [];
    for (const ref of closingPrRefs(repo, n)) {
      const pr = getJson<GiteaPr>(`/repos/${repoPath(ref.repo)}/pulls/${ref.number}`);
      const state = pr.merged ? 'MERGED' : stateOf(pr.state);
      const headRepo = pr.head?.repo?.full_name;
      const baseRepo = pr.base?.repo?.full_name;
      out.push({
        number: pr.number,
        state,
        headRefName: pr.head?.ref ?? '',
        headRefOid: pr.head?.sha ?? '',
        isCrossRepository: Boolean(headRepo && baseRepo && headRepo !== baseRepo),
      });
    }
    return out;
  };
  // The issues that block n (dependencies) or that n blocks (blocks), each with its state.
  const related = (repo: string, n: number, list: 'dependencies' | 'blocks', cached: boolean) =>
    getPages<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}/${list}`, undefined, cached).map((i): Blocker => ({
      repo: i.repository?.full_name ?? repo,
      number: i.number,
      state: stateOf(i.state),
    }));

  const issues: IssueProvider = {
    list: (repo, { state, label, search, limit }) => {
      const parsed = search !== undefined ? parseSearch(search) : null;
      const needLocal = Boolean(parsed?.text && (parsed.inTitle || parsed.inBody));
      const q = new URLSearchParams({ type: 'issues', state, limit: String(needLocal ? 50 : Math.min(50, Math.max(1, limit))) });
      if (label !== undefined) q.set('labels', label);
      if (parsed?.text) q.set('q', parsed.text);
      if (parsed?.authorMe) {
        const me = getJson<GiteaUser>('/user')?.login;
        if (me) q.set('created_by', me);
      } else if (parsed?.author) {
        q.set('created_by', parsed.author);
      }
      let items = getPages<GiteaIssue>(`/repos/${repoPath(repo)}/issues?${q.toString()}`, needLocal ? undefined : limit);
      // Both hosts drop a label they do not know from the query and list every issue.
      if (label !== undefined) items = items.filter((i) => i.labels?.some((l) => l.name.toLowerCase() === label.toLowerCase()));
      if (needLocal && parsed?.text) {
        const needle = parsed.text.toLowerCase();
        items = items.filter((i) =>
          (parsed.inTitle && i.title.toLowerCase().includes(needle))
          || (parsed.inBody && (i.body ?? '').toLowerCase().includes(needle)),
        );
      }
      return items.slice(0, limit).map((i): ListedIssue => ({
        number: i.number,
        title: i.title,
        state: stateOf(i.state),
        body: i.body ?? '',
        url: i.html_url,
        labels: (i.labels ?? []).map((l) => ({ name: l.name })),
        assignees: (i.assignees ?? []).flatMap((a) => a?.login ?? []),
        createdAt: i.created_at,
        updatedAt: i.updated_at,
        closedAt: i.closed_at ?? null,
      }));
    },

    inventory: (repo, state): IssueInventory => {
      const { api } = access();
      const rp = repoPath(repo);
      const q = new URLSearchParams({ type: 'issues', state, limit: '50' });
      let url: string | null = `${api}/repos/${rp}/issues?${q.toString()}`;
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let pageNum = 0;
      let complete = false;
      while (url) {
        pageNum++;
        const currentUrl = url;
        let res: { status: number; headers: Record<string, string>; data: GiteaIssue[] };
        try {
          res = http.send<GiteaIssue[]>('GET', currentUrl);
        } catch (e) {
          failures.push({ at: `page ${pageNum}`, error: firstErrorLine(e) });
          break;
        }
        for (const i of res.data) {
          const closed = stateOf(i.state) === 'CLOSED';
          const dup = (i.labels ?? []).some((l) => l.name.toLowerCase() === 'duplicate');
          let commentNodes: { author: { login: string | null }; body: string; createdAt: string; url: string }[] = [];
          let totalComments = 0;
          try {
            const comments = getPages<GiteaComment>(`/repos/${rp}/issues/${i.number}/comments`).sort((a, b) => a.created_at.localeCompare(b.created_at));
            totalComments = comments.length;
            if (comments.length > 100) failures.push({ at: `issue ${i.number}`, error: `100 of ${comments.length} comments fetched` });
            commentNodes = comments.slice(0, 100).map((c) => ({
              author: { login: c.user?.login ?? null },
              body: c.body,
              createdAt: c.created_at,
              url: c.html_url,
            }));
          } catch (e) {
            failures.push({ at: `issue ${i.number}`, error: firstErrorLine(e) });
          }
          let closedBy: { number: number; url?: string; state: string; mergedAt: string | null }[] = [];
          try {
            closedBy = closingPrRefs(repo, i.number).map((ref) => {
              const pr = getJson<GiteaPr>(`/repos/${repoPath(ref.repo)}/pulls/${ref.number}`);
              return {
                number: pr.number,
                ...(pr.html_url ? { url: pr.html_url } : {}),
                state: pr.merged ? 'MERGED' : stateOf(pr.state),
                mergedAt: pr.merged_at ?? null,
              };
            });
          } catch (e) {
            failures.push({ at: `issue ${i.number}`, error: firstErrorLine(e) });
          }
          issues.push({
            number: i.number,
            title: i.title,
            body: i.body ?? '',
            state: stateOf(i.state),
            stateReason: closed ? (dup ? 'DUPLICATE' : 'COMPLETED') : null,
            url: i.html_url,
            createdAt: i.created_at,
            updatedAt: i.updated_at,
            closedAt: i.closed_at ?? null,
            author: { login: i.user?.login ?? null },
            labels: { nodes: (i.labels ?? []).map((l) => ({ name: l.name })) },
            milestone: i.milestone ? { title: i.milestone.title } : null,
            assignees: { nodes: (i.assignees ?? []).filter((a): a is NonNullable<GiteaUser> => Boolean(a?.login)).map((a) => ({ login: a.login! })) },
            comments: { totalCount: totalComments, nodes: commentNodes },
            closedByPullRequestsReferences: { nodes: closedBy },
          });
        }
        try {
          url = nextLink(res.headers['link'], currentUrl, api);
        } catch (e) {
          failures.push({ at: `page ${pageNum}`, error: firstErrorLine(e) });
          break;
        }
        if (!url) complete = true;
      }
      return { viewerPermission: null, complete, issues, failures };
    },

    solved: (repo, numbers) => {
      const rp = repoPath(repo);
      const issues = new Map<number, SolvedIssue>();
      let canonical = repo;
      for (const n of numbers) {
        let i: GiteaIssue;
        try { i = getJson<GiteaIssue>(`/repos/${rp}/issues/${n}`); } catch (e) {
          if (isNotFound(e)) continue;
          throw e;
        }
        if (i.pull_request != null) continue;
        if (i.repository?.full_name) canonical = i.repository.full_name;
        const closedBy: SolvedPullRequest[] = closingPrRefs(repo, n).map((ref) => {
          const prRp = repoPath(ref.repo);
          const pr = getJson<GiteaPr>(`/repos/${prRp}/pulls/${ref.number}`);
          const files = getPages<GiteaPrFile>(`/repos/${prRp}/pulls/${ref.number}/files?limit=100`, 100);
          return {
            title: pr.title ?? '',
            merged: Boolean(pr.merged),
            mergedAt: pr.merged_at ?? null,
            baseRefOid: pr.base?.sha ?? '',
            mergeCommit: pr.merge_commit_sha ?? null,
            baseRepository: pr.base?.repo?.full_name ?? ref.repo,
            changedFiles: pr.changed_files ?? files.length,
            files: files.slice(0, 100).map((f) => ({ path: f.filename, deleted: f.status === 'deleted' })),
          };
        });
        issues.set(n, { title: i.title, body: i.body ?? '', labels: (i.labels ?? []).map((l) => l.name), closedBy });
      }
      return { repo: canonical, issues };
    },

    // Forgejo sorts by update; Gitea lists by creation alone, so its window is read and sorted here.
    // shortcut: Gitea's newest WINDOW issues of the window by creation; page further once a repository updates more between two polls.
    updatedSince: (repo, since, limit) => {
      const sorted = flavor === 'forgejo';
      const q = new URLSearchParams({ state: 'all', since, limit: String(sorted ? Math.min(50, Math.max(1, limit)) : 50), ...(sorted ? { sort: 'recentupdate' } : {}) });
      const found = getPages<GiteaIssue>(`/repos/${repoPath(repo)}/issues?${q.toString()}`, sorted ? limit : WINDOW);
      if (!sorted) found.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      return found.slice(0, limit).map((i) => ({
        number: i.number,
        url: i.html_url,
        createdAt: i.created_at,
        pullRequest: i.pull_request != null,
        title: i.title,
        user: { login: i.user?.login ?? null },
        labels: (i.labels ?? []).map((l) => l.name),
      }));
    },

    view: (repo, n) => {
      const i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`);
      const closed = stateOf(i.state) === 'CLOSED';
      const dup = (i.labels ?? []).some((l) => l.name.toLowerCase() === 'duplicate');
      return {
        state: stateOf(i.state),
        stateReason: closed ? (dup ? 'DUPLICATE' : 'COMPLETED') : null,
        title: i.title,
        body: i.body ?? '',
        labels: (i.labels ?? []).map((l) => ({ name: l.name })),
        milestone: i.milestone?.title ?? null,
        createdAt: i.created_at,
        updatedAt: i.updated_at,
      };
    },

    read: (repo, n) => {
      const i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`);
      const currentRepo = i.repository?.full_name ?? repo;
      return {
        author: i.user?.login ?? null,
        association: associationOf(i.user, currentRepo),
        editors: textEditors(repo, i),
        body: i.body ?? '',
        at: i.created_at,
        url: i.html_url,
        number: i.number,
        title: i.title,
        state: stateOf(i.state),
        labels: (i.labels ?? []).map((l) => ({ name: l.name })),
        repo: currentRepo,
        pullRequest: i.pull_request != null,
      };
    },

    closing: (repo, n) => {
      let i: GiteaIssue;
      try { i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      if (i.pull_request != null) return null;
      return { state: stateOf(i.state), labels: (i.labels ?? []).map((l) => l.name), closedBy: closingPrs(repo, n) };
    },

    issue: (repo, n) => {
      let i: GiteaIssue;
      try { i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      if (i.pull_request != null) return null;
      const prs = closingPrs(repo, n).filter((pr) => pr.state !== 'CLOSED').slice(0, 50);
      return {
        state: stateOf(i.state),
        title: i.title,
        body: i.body ?? '',
        createdAt: i.created_at,
        updatedAt: i.updated_at,
        labels: (i.labels ?? []).map((l) => l.name),
        closedBy: prs.map(({ state, isCrossRepository }) => ({ state, isCrossRepository })),
      };
    },

    labelled: (items) =>
      items.map(({ repo, number }): LabelHistory | null => {
        const rp = repoPath(repo);
        let i: GiteaIssue;
        try { i = getJson<GiteaIssue>(`/repos/${rp}/issues/${number}`); } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
        const events = timelineEvents(getPages<GiteaTimelineEvent>(`/repos/${rp}/issues/${number}/timeline?limit=50`));
        const added = events
          .filter((e) => e.event === 'labeled' && e.label !== null)
          .slice(-50)
          // Gitea/Forgejo timeline API lacks label updated_at; fail closed so renamed labels cannot pass cap-unlock checks.
          .map((e) => ({ label: e.label!, labelUpdatedAt: '9999-12-31T23:59:59.000Z', at: e.at, actor: e.actor }));
        return { labels: (i.labels ?? []).map((l) => l.name), added };
      }),

    origins: (repo, numbers) =>
      new Map(numbers.flatMap((n) => {
        try {
          const i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`);
          const author = i.user?.login ?? null;
          return [[n, { title: i.title, author, association: null, bot: isBotLogin(author), labels: (i.labels ?? []).map((l) => l.name), body: i.body ?? '' }] as const];
        } catch (e) {
          if (isNotFound(e)) return [];
          throw e;
        }
      })),

    id: (repo, n) => {
      const i = getJson<GiteaIssue>(`/repos/${repoPath(repo)}/issues/${n}`);
      return `${i.repository?.full_name ?? repo}#${i.number}`;
    },

    lastComment: (repo, n) => {
      const comments = getPages<GiteaComment>(`/repos/${repoPath(repo)}/issues/${n}/comments`);
      return comments.at(-1)?.body ?? '';
    },

    create: (repo, title, labels, body) => {
      const labelIds = ensureLabelIds(repo, labels, true);
      const { data } = http.send<GiteaIssue>('POST', `/repos/${repoPath(repo)}/issues`, {
        body: { title, body, ...(labelIds.length ? { labels: labelIds } : {}) },
      });
      return data.html_url;
    },

    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const rp = repoPath(repo);
      const patch: Record<string, unknown> = {};
      if (title !== undefined) patch['title'] = title;
      if (body !== undefined) patch['body'] = body;
      if (milestone === null) patch['milestone'] = 0;
      else if (milestone !== undefined) {
        const list = getPages<{ id: number; title: string }>(`/repos/${rp}/milestones?state=all`);
        const found = list.find((m) => m.title === milestone);
        if (!found) throw httpError(404, `Milestone ${milestone} not found`);
        patch['milestone'] = found.id;
      }
      if (Object.keys(patch).length) http.send('PATCH', `/repos/${rp}/issues/${n}`, { body: patch });
      if (addLabels.length) {
        const ids = ensureLabelIds(repo, addLabels, true);
        if (ids.length) http.send('POST', `/repos/${rp}/issues/${n}/labels`, { body: { labels: ids } });
      }
      if (removeLabels.length) {
        const current = getJson<GiteaLabel[]>(`/repos/${rp}/issues/${n}/labels`);
        for (const name of removeLabels) {
          const found = current.find((l) => l.name.toLowerCase() === name.toLowerCase());
          if (found) http.send('DELETE', `/repos/${rp}/issues/${n}/labels/${found.id}`);
        }
      }
    },

    close: (repo, n, { duplicateOf, comment }) => {
      const rp = repoPath(repo);
      if (comment !== undefined) http.send('POST', `/repos/${rp}/issues/${n}/comments`, { body: { body: comment } });
      if (duplicateOf !== undefined) {
        const [dupId] = ensureLabelIds(repo, ['duplicate'], true);
        if (dupId !== undefined) http.send('POST', `/repos/${rp}/issues/${n}/labels`, { body: { labels: [dupId] } });
      }
      http.send('PATCH', `/repos/${rp}/issues/${n}`, { body: { state: 'closed' } });
    },

    reopen: (repo, n) => {
      http.send('PATCH', `/repos/${repoPath(repo)}/issues/${n}`, { body: { state: 'open' } });
    },

    canCloseAsDuplicate: () => true,

    addLabel: (repo, n, name) => {
      const [id] = ensureLabelIds(repo, [name], true);
      if (id === undefined) throw new Error(`Could not resolve label ${name}`);
      http.send('POST', `/repos/${repoPath(repo)}/issues/${n}/labels`, { body: { labels: [id] } });
    },

    removeLabel: (repo, n, name) => {
      const rp = repoPath(repo);
      const current = getJson<GiteaLabel[]>(`/repos/${rp}/issues/${n}/labels`);
      const found = current.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!found) throw httpError(404, `Label ${name} is not on ${repo}#${n}`);
      http.send('DELETE', `/repos/${rp}/issues/${n}/labels/${found.id}`);
    },

    createLabel: (repo, { name, description, color }) => {
      const hex = color === undefined ? '#428bca' : color.startsWith('#') ? color : `#${color}`;
      http.send('POST', `/repos/${repoPath(repo)}/labels`, { body: { name, description, color: hex } });
    },

    comments: (repo, n, cached) =>
      getPages<GiteaComment>(`/repos/${repoPath(repo)}/issues/${n}/comments`, undefined, cached)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((c): Post => ({ author: c.user?.login ?? null, association: associationOf(c.user, repo), editors: editorsOf(c), body: c.body, at: c.created_at, url: c.html_url })),

    // The page of an attachment takes the API's token too (https://github.com/go-gitea/gitea/blob/v1.24.0/services/auth/oauth2.go).
    picture: (_repo, link) => {
      const { base } = giteaBase(flavor);
      const id = /\/attachments\/([0-9a-f-]{36})$/i.exec(pathBelow(base, link) ?? '')?.[1];
      return id ? { url: `${base}/attachments/${id}`, headers: access().headers } : null;
    },

    comment: (repo, n, body) => {
      return http.send<GiteaComment>('POST', `/repos/${repoPath(repo)}/issues/${n}/comments`, { body: { body } }).data.html_url;
    },

    login: () => getJson<{ login: string }>('/user').login,
    viewerPermission: (repo) => permOf(getJson<{ permissions?: { admin?: boolean; push?: boolean; pull?: boolean } }>(`/repos/${repoPath(repo)}`).permissions) ?? '',
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's search text (the host's q), within the repository's open issues.
    triggerEvents: (...ask) => trackerEvents(() => issues, 'Gitea and Forgejo', (repo, query) => {
      if (query.trim() === '' || query.length > 256 || /[\u0000-\u001f]/.test(query)) throw new Error(`issue.matched: the Gitea or Forgejo query is no search text of 1 to 256 characters: ${query}`);
      const q = new URLSearchParams({ state: 'open', type: 'issues', q: query, limit: '50' });
      return getPages<GiteaIssue>(`/repos/${repoPath(repo)}/issues?${q.toString()}`, 100).map((i) => issueMatch(`issue:${i.number}`, i.updated_at, i.number, i.title, i.html_url));
    })(...ask),

    events: (repo, n, cached) => timelineEvents(getPages<GiteaTimelineEvent>(`/repos/${repoPath(repo)}/issues/${n}/timeline?limit=50`, undefined, cached)),
    timeline: (repo, n) => timelineEvents(getPages<GiteaTimelineEvent>(`/repos/${repoPath(repo)}/issues/${n}/timeline?limit=50`)),

    labelNames: (repo) => getPages<GiteaLabel>(`/repos/${repoPath(repo)}/labels?limit=50`).map((l) => l.name),
    blockers: (repo, n, cached) => related(repo, n, 'dependencies', cached),
    blocking: (repo, n) => related(repo, n, 'blocks', false),

    addBlocker: (repo, n, id) => {
      http.send('POST', `/repos/${repoPath(repo)}/issues/${n}/dependencies`, { body: parseIssueMeta(repo, id) });
    },

    removeBlocker: (repo, n, id) => {
      http.send('DELETE', `/repos/${repoPath(repo)}/issues/${n}/dependencies`, { body: parseIssueMeta(repo, id) });
    },
  };
  return issues;
};

export const forgejoIssues = (run: Run = httpRunner()): IssueProvider => giteaIssues(run, 'forgejo');
