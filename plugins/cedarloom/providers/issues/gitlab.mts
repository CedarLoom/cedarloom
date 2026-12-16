// The GitLab issue provider (contract.mts), over GitLab's REST API v4 (https://docs.gitlab.com/api/issues/).
// A repository is a project path (for example group/project or group/sub/project), URL-encoded on the API path.
import type { Run } from '../repository/contract.mts';
import type { Blocker, ClosingPullRequest, IssueEvent, IssueProvider, LabelHistory, ListedIssue, Post } from './contract.mts';
import { conditionalGet, httpError, httpRunner, isNotFound, json, nextLink } from './http.mts';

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
  web_url: string;
};
type GitLabMr = {
  iid: number;
  state: string;
  source_branch?: string;
  sha?: string;
  diff_refs?: { head_sha?: string } | null;
  source_project_id?: number;
  target_project_id?: number;
};
type GitLabNote = { id: number; body: string; author?: GitLabUser; created_at: string; system?: boolean };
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

  return {
    list: (repo, { state, label, search, limit }) => {
      const q = new URLSearchParams({
        state: state === 'open' ? 'opened' : state,
        order_by: 'created_at',
        sort: 'desc',
        per_page: String(Math.min(100, Math.max(1, limit))),
      });
      if (label !== undefined) q.set('labels', label);
      if (search !== undefined) q.set('search', search);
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

    updatedSince: (repo, since, limit) => {
      const q = new URLSearchParams({
        state: 'all',
        updated_after: since,
        order_by: 'updated_at',
        sort: 'desc',
        per_page: String(Math.min(100, Math.max(1, limit))),
      });
      return getPages<GitLabIssue>(`${project(repo)}/issues?${q.toString()}`, limit).map((i) => ({
        title: i.title,
        user: { login: i.author?.username ?? null },
        labels: i.labels ?? [],
      }));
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
        association: author ? 'MEMBER' : 'NONE',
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
          .map((e) => ({ label: e.label!.name, labelUpdatedAt: e.created_at, at: e.created_at, actor: e.user?.username ?? null }));
        return { labels: i.labels ?? [], added };
      }),

    id: (repo, n) => {
      const i = getJson<GitLabIssue>(`${project(repo)}/issues/${n}`);
      return `${i.project_id}:${i.iid}`;
    },

    lastComment: (repo, n) => {
      const notes = getPages<GitLabNote>(`${project(repo)}/issues/${n}/notes?sort=desc&order_by=created_at&per_page=100`, 100);
      return notes.find((note) => !note.system)?.body ?? '';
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
        const list = getJson<{ id: number; title: string }[]>(`${project(repo)}/milestones?title=${encodeURIComponent(milestone)}`);
        const found = list.find((m) => m.title === milestone);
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
        .map((note): Post => {
          const author = note.author?.username ?? null;
          return { author, association: author ? 'MEMBER' : 'NONE', body: note.body, at: note.created_at, url: `${base}/${repo}/-/issues/${n}#note_${note.id}` };
        });
    },

    comment: (repo, n, body) => {
      const { base, api, headers } = config();
      const { data } = json<GitLabNote>(run, 'POST', `${api}${project(repo)}/issues/${n}/notes`, { headers, body: { body } });
      return `${base}/${repo}/-/issues/${n}#note_${data.id}`;
    },

    commentPullRequest: (repo, n, body) => {
      const { base, api, headers } = config();
      const { data } = json<GitLabNote>(run, 'POST', `${api}${project(repo)}/merge_requests/${n}/notes`, { headers, body: { body } });
      return `${base}/${repo}/-/merge_requests/${n}#note_${data.id}`;
    },

    events: (repo, n, cached) => readEvents(repo, n, cached),
    timeline: (repo, n) => readEvents(repo, n, false),

    blockers: (repo, n, cached) =>
      getPages<GitLabLink>(`${project(repo)}/issues/${n}/links`, undefined, cached)
        .filter((l) => l.link_type === 'is_blocked_by')
        .map((l): Blocker => ({ repo: repoFromUrl(l.web_url, repo), number: l.iid, state: stateOf(l.state) })),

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
};
