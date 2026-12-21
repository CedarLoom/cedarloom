// The GitLab issue provider (../contract.mts), over GitLab's REST API v4 (https://docs.gitlab.com/api/issues/).
// A repository is a project path (for example group/project or group/sub/project), URL-encoded on the API path.
import type { Run } from '../contract.mts';
import type { Blocker, ClosingPullRequest, IssueEvent, IssueInventory, IssueProvider, LabelHistory, ListedIssue, IssuePost, SolvedIssue, SolvedPullRequest } from '../contract.mts';
import { issueMatch, trackerEvents } from '../issue-events.mts';
import { questionReadOf } from '../question-read.mts';
import { UNKNOWN_EDITOR, type Editor } from '../contract.mts';
import { conditionalGet, firstErrorLine, httpError, httpRunner, isNotFound, json, nextLink, parseSearch } from '../http.mts';

type GitLabUser = { id?: number; username?: string; name?: string } | null;
type GitLabIssue = {
  id: number;
  iid: number;
  project_id: number;
  title: string;
  description?: string | null;
  state: string;
  created_at: string;
  updated_at: string;
  closed_at?: string | null;
  labels?: string[];
  milestone?: { id: number; title: string } | null;
  author?: GitLabUser;
  assignees?: GitLabUser[];
  web_url: string;
};
type GitLabMr = {
  iid: number;
  title?: string;
  state: string;
  created_at?: string;
  updated_at?: string;
  author?: GitLabUser;
  labels?: string[];
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  web_url?: string;
  changes_count?: string | number | null;
  source_branch?: string;
  sha?: string;
  diff_refs?: { base_sha?: string; head_sha?: string } | null;
  source_project_id?: number;
  target_project_id?: number;
};
type GitLabDiff = { old_path: string; new_path: string; deleted_file?: boolean };
type GitLabNote = { id: number; body: string; author?: GitLabUser; created_at: string; updated_at?: string; system?: boolean };
// The fields of GitLab's issue list an issue.matched filter takes, which narrow the open issues of the project.
const MATCH_FILTERS = ['labels', 'not[labels]', 'assignee_username', 'author_username', 'milestone', 'search', 'in'];
type GitLabLabelEvent = { created_at: string; user?: GitLabUser; action: string; label?: { name: string } | null };
type GitLabStateEvent = { created_at: string; user?: GitLabUser; state: string };
type GitLabLink = { id: number; iid: number; issue_link_id: number; project_id: number; state: string; link_type: string; web_url?: string };
type GitLabLabel = { id: number; name: string };

const stateOf = (state: string) => (state === 'closed' ? 'CLOSED' : 'OPEN');
const mrStateOf = (state: string) => (state === 'merged' ? 'MERGED' : state === 'opened' ? 'OPEN' : 'CLOSED');

// Extracts the project path from a GitLab issue web_url (https://host/group/sub/-/issues/1 or .../issues/1).
function repoFromUrl(webUrl: string | undefined, fallback: string): string {
  if (!webUrl) return fallback;
  try {
    const pathname = new URL(webUrl).pathname.replace(/^\/+/, '');
    const m = /^(.+?)(?:\/-)?\/issues\/\d+(?:[/?#]|$)/.exec(pathname);
    return m?.[1] ?? fallback;
  } catch {
    return fallback;
  }
}

// Module-level ETag cache so repeated hosted() calls share conditional GET state across watcher polls.
const etagCache = new Map<string, { etag: string; body: string }>();

export const gitlabIssues = (run: Run = httpRunner()): IssueProvider => {
  const config = () => {
    const raw = (process.env['GITLAB_HOST'] || 'https://gitlab.com').replace(/\/+$/, '');
    const base = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const token = process.env['GITLAB_TOKEN'];
    const headers: Record<string, string> = token ? { 'PRIVATE-TOKEN': token } : {};
    return { base, api: `${base}/api/v4`, headers };
  };
  const project = (repo: string) => `/projects/${encodeURIComponent(repo)}`;

  // The account that last edited an issue's description, which only GraphQL names (no earlier editor); unknown where the answer lacks the issue. A failed call throws.
  const descriptionEditors = (repo: string, n: number): Editor[] => {
    const { base, headers } = config();
    const res = json<{ data?: { project?: { issue?: { lastEditedAt: string | null; lastEditedBy: { username: string } | null } | null } | null }; errors?: unknown }>(run, 'POST', `${base}/api/graphql`, {
      headers,
      body: { query: 'query($path: ID!, $iid: String!) { project(fullPath: $path) { issue(iid: $iid) { lastEditedAt lastEditedBy { username } } } }', variables: { path: repo, iid: String(n) } },
    }).data;
    const issue = res.errors ? undefined : res.data?.project?.issue;
    if (!issue) return [UNKNOWN_EDITOR];
    return issue.lastEditedAt === null ? [] : [{ author: issue.lastEditedBy?.username ?? null, association: 'NONE' }];
  };

  const getJson = <T,>(path: string, cached = false): T => {
    const { api, headers } = config();
    const url = `${api}${path}`;
    if (cached) return JSON.parse(conditionalGet(run, url, { Accept: 'application/json', ...headers }, etagCache).body) as T;
    return json<T>(run, 'GET', url, { headers }).data;
  };

  const getPages = <T,>(path: string, limit?: number, cached = false): T[] => {
    const { api, headers } = config();
    let url: string | null = `${api}${path}`;
    const out: T[] = [];
    let first = true;
    while (url) {
      if (cached && first) {
        const currentUrl = url;
        const res = conditionalGet(run, currentUrl, { Accept: 'application/json', ...headers }, etagCache, (r) => nextLink(r.headers['link'], currentUrl, api) === null);
        const page = JSON.parse(res.body) as T[];
        out.push(...page);
        url = nextLink(res.headers['link'], currentUrl, api);
        first = false;
      } else {
        const res = json<T[]>(run, 'GET', url, { headers });
        out.push(...res.data);
        url = nextLink(res.headers['link'], url, api);
        first = false;
      }
      if (limit !== undefined && out.length >= limit) return out.slice(0, limit);
    }
    return out;
  };

  const readEvents = (repo: string, n: number, cached: boolean): IssueEvent[] => {
    const labelEvents = getPages<GitLabLabelEvent>(`${project(repo)}/issues/${n}/resource_label_events?per_page=100`, undefined, cached);
    const stateEvents = getPages<GitLabStateEvent>(`${project(repo)}/issues/${n}/resource_state_events?per_page=100`, undefined, cached);
    const events: IssueEvent[] = [];
    for (const e of labelEvents) {
      if (!e.label?.name) continue;
      if (e.action === 'add') events.push({ event: 'labeled', label: e.label.name, actor: e.user?.username ?? null, at: e.created_at });
      else if (e.action === 'remove') events.push({ event: 'unlabeled', label: e.label.name, actor: e.user?.username ?? null, at: e.created_at });
    }
    // shortcut: every history read also reads the system notes, which only assigned and moved events need; split the read by event once the extra call per issue shows in a watcher's API use.
    // Assignee and status changes are system notes only: "assigned to @a and unassigned @b", "set status to **In progress**" (Premium).
    for (const note of getPages<GitLabNote>(`${project(repo)}/issues/${n}/notes?activity_filter=only_activity&per_page=100&sort=asc`, undefined, cached)) {
      if (!note.system) continue;
      const actor = note.author?.username ?? null;
      const assigned = /^assigned to (.+?)(?: and unassigned .*)?$/.exec(note.body)?.[1];
      for (const m of assigned?.matchAll(/@([\w.-]+)/g) ?? []) events.push({ event: 'assigned', label: null, actor, at: note.created_at, to: m[1]! });
      const status = /^set status to \*\*(.+)\*\*/.exec(note.body)?.[1];
      if (status) events.push({ event: 'moved', label: null, actor, at: note.created_at, to: status });
    }
    for (const e of stateEvents) {
      if (e.state === 'closed') events.push({ event: 'closed', label: null, actor: e.user?.username ?? null, at: e.created_at });
      else if (e.state === 'reopened') events.push({ event: 'reopened', label: null, actor: e.user?.username ?? null, at: e.created_at });
    }
    return events.sort((a, b) => a.at.localeCompare(b.at));
  };

  const toClosing = (mr: GitLabMr): ClosingPullRequest => ({
    number: mr.iid,
    state: mrStateOf(mr.state),
    headRefName: mr.source_branch ?? '',
    headRefOid: mr.sha ?? mr.diff_refs?.head_sha ?? '',
    isCrossRepository: mr.source_project_id !== undefined && mr.target_project_id !== undefined && mr.source_project_id !== mr.target_project_id,
  });
  // The issues linked to n as type, each with its state.
  const links = (repo: string, n: number, type: string, cached: boolean) =>
    getPages<GitLabLink>(`${project(repo)}/issues/${n}/links`, undefined, cached)
      .filter((l) => l.link_type === type)
      .map((l): Blocker => ({ repo: repoFromUrl(l.web_url, repo), number: l.iid, state: stateOf(l.state) }));

  const issues: IssueProvider = {
    list: (repo, { state, label, search, limit }) => {
      const q = new URLSearchParams({
        state: state === 'open' ? 'opened' : state,
        order_by: 'created_at',
        sort: 'desc',
        per_page: String(Math.min(100, Math.max(1, limit))),
      });
      if (label !== undefined) q.set('labels', label);
      if (search !== undefined) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          q.set('search', parsed.text);
          if (parsed.inTitle && !parsed.inBody) q.set('in', 'title');
          else if (parsed.inBody && !parsed.inTitle) q.set('in', 'description');
        }
        if (parsed.authorMe) q.set('scope', 'created_by_me');
        else if (parsed.author) q.set('author_username', parsed.author);
      }
      return getPages<GitLabIssue>(`${project(repo)}/issues?${q.toString()}`, limit).map((i): ListedIssue => ({
        number: i.iid,
        title: i.title,
        state: stateOf(i.state),
        body: i.description ?? '',
        url: i.web_url,
        labels: (i.labels ?? []).map((name) => ({ name })),
        createdAt: i.created_at,
        updatedAt: i.updated_at,
        closedAt: i.closed_at ?? null,
      }));
    },

    inventory: (repo, state): IssueInventory => {
      const { base, api, headers } = config();
      const q = new URLSearchParams({
        state: state === 'open' ? 'opened' : state,
        order_by: 'created_at',
        sort: 'asc',
        per_page: '100',
      });
      let url: string | null = `${api}${project(repo)}/issues?${q.toString()}`;
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let pageNum = 0;
      let complete = false;
      while (url) {
        pageNum++;
        const currentUrl = url;
        let res: { status: number; headers: Record<string, string>; data: GitLabIssue[] };
        try {
          res = json<GitLabIssue[]>(run, 'GET', currentUrl, { headers });
        } catch (e) {
          failures.push({ at: `page ${pageNum}`, error: firstErrorLine(e) });
          break;
        }
        for (const i of res.data) {
          let commentNodes: { author: { login: string | null }; body: string; createdAt: string; url: string }[] = [];
          let totalComments = 0;
          try {
            const notes = getPages<GitLabNote>(`${project(repo)}/issues/${i.iid}/notes?sort=asc&order_by=created_at&per_page=100`).filter((n) => !n.system);
            totalComments = notes.length;
            if (notes.length > 100) failures.push({ at: `issue ${i.iid}`, error: `100 of ${notes.length} comments fetched` });
            commentNodes = notes.slice(0, 100).map((note) => ({
              author: { login: note.author?.username ?? null },
              body: note.body,
              createdAt: note.created_at,
              url: `${base}/${repo}/-/issues/${i.iid}#note_${note.id}`,
            }));
          } catch (e) {
            failures.push({ at: `issue ${i.iid}`, error: firstErrorLine(e) });
          }
          let closedBy: { number: number; url?: string; state: string; mergedAt: string | null }[] = [];
          try {
            closedBy = getPages<GitLabMr>(`${project(repo)}/issues/${i.iid}/closed_by?per_page=100`).map((mr) => ({
              number: mr.iid,
              ...(mr.web_url ? { url: mr.web_url } : {}),
              state: mrStateOf(mr.state),
              mergedAt: mr.merged_at ?? null,
            }));
          } catch (e) {
            failures.push({ at: `issue ${i.iid}`, error: firstErrorLine(e) });
          }
          issues.push({
            number: i.iid,
            title: i.title,
            body: i.description ?? '',
            state: stateOf(i.state),
            stateReason: i.state === 'closed' ? 'COMPLETED' : null,
            url: i.web_url,
            createdAt: i.created_at,
            updatedAt: i.updated_at,
            closedAt: i.closed_at ?? null,
            author: { login: i.author?.username ?? null },
            labels: { nodes: (i.labels ?? []).map((name) => ({ name })) },
            milestone: i.milestone ? { title: i.milestone.title } : null,
            assignees: { nodes: (i.assignees ?? []).filter((a): a is NonNullable<GitLabUser> => Boolean(a?.username)).map((a) => ({ login: a.username! })) },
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
      const issues = new Map<number, SolvedIssue>();
      for (const n of numbers) {
        let i: GitLabIssue;
        try { i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`); } catch (e) {
          if (isNotFound(e)) continue;
          throw e;
        }
        const mrs = getPages<GitLabMr>(`${project(repo)}/issues/${n}/closed_by?per_page=100`);
        const closedBy: SolvedPullRequest[] = mrs.map((summary) => {
          const mr = getJson<GitLabMr>(`${project(repo)}/merge_requests/${summary.iid}`);
          const diffs = getPages<GitLabDiff>(`${project(repo)}/merge_requests/${mr.iid}/diffs?per_page=100`, 100);
          const count = Number.parseInt(String(mr.changes_count ?? ''), 10);
          return {
            title: mr.title ?? summary.title ?? '',
            merged: mr.state === 'merged',
            mergedAt: mr.merged_at ?? null,
            baseRefOid: mr.diff_refs?.base_sha ?? '',
            mergeCommit: mr.merge_commit_sha ?? null,
            baseRepository: mr.target_project_id === undefined || mr.target_project_id === i.project_id ? repo : null,
            changedFiles: Number.isFinite(count) && count > 0 ? count : diffs.length,
            files: diffs.slice(0, 100).map((d) => ({ path: d.deleted_file ? (d.old_path || d.new_path) : d.new_path, deleted: Boolean(d.deleted_file) })),
          };
        });
        issues.set(n, { title: i.title, body: i.description ?? '', closedBy });
      }
      return { repo, issues };
    },

    updatedSince: (repo, since, limit) => {
      const q = new URLSearchParams({
        state: 'all',
        updated_after: since,
        order_by: 'updated_at',
        sort: 'desc',
        per_page: String(Math.min(100, Math.max(1, limit))),
      });
      const issues = getPages<GitLabIssue>(`${project(repo)}/issues?${q.toString()}`, limit).map((i) => ({
        updatedAt: i.updated_at,
        item: { number: i.iid, url: i.web_url, title: i.title, user: { login: i.author?.username ?? null }, labels: i.labels ?? [], createdAt: i.created_at, pullRequest: false },
      }));
      const mrs = getPages<GitLabMr>(`${project(repo)}/merge_requests?${q.toString()}`, limit).map((mr) => ({
        updatedAt: mr.updated_at ?? '',
        item: { number: mr.iid, url: mr.web_url ?? '', title: mr.title ?? '', user: { login: mr.author?.username ?? null }, labels: mr.labels ?? [], createdAt: mr.created_at ?? '', pullRequest: true },
      }));
      return [...issues, ...mrs]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map((x) => x.item);
    },

    view: (repo, n) => {
      const i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`);
      return {
        state: stateOf(i.state),
        stateReason: i.state === 'closed' ? 'COMPLETED' : null,
        title: i.title,
        body: i.description ?? '',
        labels: (i.labels ?? []).map((name) => ({ name })),
        milestone: i.milestone?.title ?? null,
        createdAt: i.created_at,
        updatedAt: i.updated_at,
      };
    },

    read: (repo, n) => {
      const i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`);
      const author = i.author?.username ?? null;
      return {
        author,
        association: 'NONE',
        editors: descriptionEditors(repo, n),
        body: i.description ?? '',
        at: i.created_at,
        url: i.web_url,
        number: i.iid,
        title: i.title,
        state: stateOf(i.state),
        labels: (i.labels ?? []).map((name) => ({ name })),
        repo: repoFromUrl(i.web_url, repo),
        pullRequest: false,
      };
    },

    closing: (repo, n) => {
      let i: GitLabIssue;
      try { i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const mrs = getPages<GitLabMr>(`${project(repo)}/issues/${n}/closed_by?per_page=100`);
      return { state: stateOf(i.state), labels: i.labels ?? [], closedBy: mrs.map(toClosing) };
    },

    issue: (repo, n) => {
      let i: GitLabIssue;
      try { i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const mrs = getPages<GitLabMr>(`${project(repo)}/issues/${n}/closed_by?per_page=100`)
        .map(toClosing)
        .filter((mr) => mr.state !== 'CLOSED')
        .slice(0, 50);
      return {
        state: stateOf(i.state),
        title: i.title,
        body: i.description ?? '',
        createdAt: i.created_at,
        updatedAt: i.updated_at,
        labels: i.labels ?? [],
        closedBy: mrs.map(({ state, isCrossRepository }) => ({ state, isCrossRepository })),
      };
    },

    labelled: (items) =>
      items.map(({ repo, number }): LabelHistory | null => {
        let i: GitLabIssue;
        try { i = getJson<GitLabIssue>(`${project(repo)}/issues/${number}`); } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
        const events = getPages<GitLabLabelEvent>(`${project(repo)}/issues/${number}/resource_label_events?per_page=100`);
        const added = events
          .filter((e) => e.action === 'add' && e.label?.name)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .slice(-50)
          // GitLab's resource_label_events API lacks label updated_at; fail closed so renamed labels cannot pass cap-unlock checks.
          .map((e) => ({ label: e.label!.name, labelUpdatedAt: '9999-12-31T23:59:59.000Z', at: e.created_at, actor: e.user?.username ?? null }));
        return { labels: i.labels ?? [], added };
      }),

    id: (repo, n) => {
      const i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`);
      return `${i.project_id}:${i.iid}`;
    },

    lastComment: (repo, n) => {
      const { api, headers } = config();
      let url: string | null = `${api}${project(repo)}/issues/${n}/notes?sort=desc&order_by=created_at&per_page=100`;
      while (url) {
        const res = json<GitLabNote[]>(run, 'GET', url, { headers });
        const human = res.data.find((note) => !note.system);
        if (human) return human.body;
        url = nextLink(res.headers['link'], url, api);
      }
      return '';
    },

    create: (repo, title, labels, body) => {
      const { api, headers } = config();
      const { data } = json<GitLabIssue>(run, 'POST', `${api}${project(repo)}/issues`, {
        headers,
        body: { title, description: body, ...(labels.length ? { labels: labels.join(',') } : {}) },
      });
      return data.web_url;
    },

    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const { api, headers } = config();
      const payload: Record<string, unknown> = {};
      if (title !== undefined) payload['title'] = title;
      if (body !== undefined) payload['description'] = body;
      if (addLabels.length) payload['add_labels'] = addLabels.join(',');
      if (removeLabels.length) payload['remove_labels'] = removeLabels.join(',');
      if (milestone === null) payload['milestone_id'] = 0;
      else if (milestone !== undefined) {
        const list = getJson<{ id: number; title: string; project_id?: number }[]>(
          `${project(repo)}/milestones?title=${encodeURIComponent(milestone)}&include_ancestors=true`,
        );
        const matches = list.filter((m) => m.title === milestone);
        const found = matches.find((m) => m.project_id !== undefined) ?? matches[0];
        if (!found) throw httpError(404, `GitLab milestone ${milestone} not found`);
        payload['milestone_id'] = found.id;
      }
      if (Object.keys(payload).length) json(run, 'PUT', `${api}${project(repo)}/issues/${n}`, { headers, body: payload });
    },

    close: (repo, n, { duplicateOf, comment }) => {
      const { api, headers } = config();
      if (comment !== undefined) {
        json(run, 'POST', `${api}${project(repo)}/issues/${n}/notes`, { headers, body: { body: comment } });
      }
      if (duplicateOf !== undefined) {
        json(run, 'POST', `${api}${project(repo)}/issues/${n}/notes`, { headers, body: { body: `/duplicate #${duplicateOf}` } });
        return;
      }
      json(run, 'PUT', `${api}${project(repo)}/issues/${n}`, { headers, body: { state_event: 'close' } });
    },

    reopen: (repo, n) => {
      const { api, headers } = config();
      json(run, 'PUT', `${api}${project(repo)}/issues/${n}`, { headers, body: { state_event: 'reopen' } });
    },

    canCloseAsDuplicate: () => true,

    addLabel: (repo, n, name) => {
      const { api, headers } = config();
      json(run, 'PUT', `${api}${project(repo)}/issues/${n}`, { headers, body: { add_labels: name } });
    },

    removeLabel: (repo, n, name) => {
      const { api, headers } = config();
      const i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`);
      if (!(i.labels ?? []).includes(name)) throw httpError(404, `Label ${name} is not on ${repo}#${n}`);
      json(run, 'PUT', `${api}${project(repo)}/issues/${n}`, { headers, body: { remove_labels: name } });
    },

    createLabel: (repo, { name, description, color }, force = false) => {
      const { api, headers } = config();
      const hex = color === undefined ? '#428BCA' : color.startsWith('#') ? color : `#${color}`;
      if (force) {
        const list = getJson<GitLabLabel[]>(`${project(repo)}/labels?search=${encodeURIComponent(name)}`);
        const existing = list.find((l) => l.name === name);
        if (existing) {
          json(run, 'PUT', `${api}${project(repo)}/labels/${existing.id}`, { headers, body: { new_name: name, description, color: hex } });
          return;
        }
      }
      json(run, 'POST', `${api}${project(repo)}/labels`, { headers, body: { name, description, color: hex } });
    },

    comments: (repo, n, cached) => {
      const { base } = config();
      const notes = getPages<GitLabNote>(`${project(repo)}/issues/${n}/notes?sort=asc&order_by=created_at&per_page=100`, undefined, cached);
      return notes
        .filter((note) => !note.system)
        .map((note): IssuePost => {
          const author = note.author?.username ?? null;
          // REST names no editor of a note: an edited one counts as unknown.
          const edited = note.updated_at !== undefined && note.updated_at !== note.created_at;
          return { author, association: 'NONE', editors: edited ? [UNKNOWN_EDITOR] : [], body: note.body, at: note.created_at, url: `${base}/${repo}/-/issues/${n}#note_${note.id}` };
        });
    },

    comment: (repo, n, body) => {
      const { base, api, headers } = config();
      const { data } = json<GitLabNote>(run, 'POST', `${api}${project(repo)}/issues/${n}/notes`, { headers, body: { body } });
      return `${base}/${repo}/-/issues/${n}#note_${data.id}`;
    },

    login: () => getJson<{ username: string }>('/user').username,
    // The higher of the project's and its group's access level: 50 owner, 40 maintainer, 30 developer, 20 reporter, 10 guest.
    viewerPermission: (repo) => {
      const { permissions } = getJson<{ permissions?: { project_access?: { access_level?: number } | null; group_access?: { access_level?: number } | null } }>(project(repo));
      const n = Math.max(permissions?.project_access?.access_level ?? 0, permissions?.group_access?.access_level ?? 0);
      return n >= 50 ? 'ADMIN' : n >= 40 ? 'MAINTAIN' : n >= 30 ? 'WRITE' : n >= 20 ? 'TRIAGE' : n >= 10 ? 'READ' : '';
    },
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's filter as JSON, within the project's open issues: MATCH_FILTERS names the fields the issue list takes.
    triggerEvents: (...ask) => trackerEvents(() => issues, 'GitLab', (repo, query) => {
      let wanted: unknown;
      try { wanted = JSON.parse(query); } catch { throw new Error(`issue.matched: the GitLab query is no filter as JSON: ${query}`); }
      if (wanted === null || typeof wanted !== 'object' || Array.isArray(wanted)) throw new Error(`issue.matched: the GitLab query is no filter object: ${query}`);
      if (Object.keys(wanted).length === 0) throw new Error('issue.matched: the GitLab filter names no field');
      const q = new URLSearchParams({ state: 'opened', order_by: 'updated_at', sort: 'desc', per_page: '100' });
      for (const [key, value] of Object.entries(wanted)) {
        if (!MATCH_FILTERS.includes(key)) throw new Error(`issue.matched: the GitLab filter takes ${MATCH_FILTERS.join(', ')}, not ${key}`);
        // Only the label fields take a list: GitLab reads a comma list in another field as one name.
        const listed = key === 'labels' || key === 'not[labels]';
        const values = Array.isArray(value) && listed ? value : [value];
        if (!values.length || !values.every((v) => typeof v === 'string' && v.length > 0)) throw new Error(`issue.matched: the GitLab filter ${key} takes a text${listed ? ' or a list of texts' : ''}`);
        q.set(key, values.join(','));
      }
      return getPages<GitLabIssue>(`${project(repo)}/issues?${q.toString()}`, 100).map((i) => issueMatch(`issue:${i.iid}`, i.updated_at, i.iid, i.title, i.web_url));
    })(...ask),

    events: (repo, n, cached) => readEvents(repo, n, cached),
    timeline: (repo, n) => readEvents(repo, n, false),

    labelNames: (repo) => getPages<GitLabLabel>(`${project(repo)}/labels`).map((l) => l.name),
    blockers: (repo, n, cached) => links(repo, n, 'is_blocked_by', cached),
    blocking: (repo, n) => links(repo, n, 'blocks', false),

    addBlocker: (repo, n, id) => {
      const { api, headers } = config();
      const [targetProject, targetIid] = id.includes(':') ? id.split(':', 2) : id.includes('#') ? id.split('#', 2) : [repo, id];
      json(run, 'POST', `${api}${project(repo)}/issues/${n}/links`, {
        headers,
        body: { target_project_id: targetProject, target_issue_iid: targetIid, link_type: 'is_blocked_by' },
      });
    },

    removeBlocker: (repo, n, id) => {
      const { api, headers } = config();
      const [targetProject, targetIid] = id.includes(':') ? id.split(':', 2) : id.includes('#') ? id.split('#', 2) : ['', id];
      const links = getPages<GitLabLink>(`${project(repo)}/issues/${n}/links`);
      const found = links.find((l) =>
        l.link_type === 'is_blocked_by'
        && (String(l.issue_link_id) === id || (String(l.iid) === targetIid && (!targetProject || String(l.project_id) === targetProject || repoFromUrl(l.web_url, '') === targetProject))),
      );
      if (!found) throw httpError(404, `Blocker ${id} is not on ${repo}#${n}`);
      json(run, 'DELETE', `${api}${project(repo)}/issues/${n}/links/${found.issue_link_id}`, { headers });
    },
  };
  return issues;
};
