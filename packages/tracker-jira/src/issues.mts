// The Jira issue provider (packages/contracts/src/tracker.mts), for Jira Cloud (/rest/api/3, ADF) and Jira Data Center (/rest/api/2, Bearer token).
// A repository is a Jira project key (for example PROJ); issues are addressed as <PROJ>-<n>.
import type { Run } from '@cedarloom/contracts/tracker';
import type { Blocker, ClosingPullRequest, IssueEvent, IssueInventory, IssueProvider, LabelHistory, ListedIssue, Post, SolvedIssue } from '@cedarloom/contracts/tracker';
import { createdWith, issueMatch, trackerEvents } from '@cedarloom/providers/tracker/issue-events';
import { named, questionReadOf } from '@cedarloom/providers/tracker/question-read';
import { NoClosingStep } from '@cedarloom/contracts/no-closing-step';
import { UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import { type EtagCache, firstErrorLine, httpClient, httpError, httpRunner, isNotFound, parseSearch } from '@cedarloom/providers/tracker/http';
import { type HistoryPage, textHistory } from '@cedarloom/providers/tracker/text-history';
import { adfToMarkdown, markdownToAdf } from './adf.mts';
import { changelogEvents, closingFromLinks, closingStep, escapeJql, issueKey, type JiraComment, type JiraHistory, type JiraIssue, type JiraRemoteLink, type JiraStatus, type JiraTransition, type JiraUser, jqlDate, mayHaveLinks, parseKey, type Reason, reasonOf, solvedFromLinks, stateOf, textEditors, userLogin } from './model.mts';

// Module-level ETag cache so repeated hosted() calls share conditional GET state across watcher polls.
const etags: EtagCache = new Map();
// The address of the site behind each gateway address, read once per process.
const sites = new Map<string, string>();

// The API's address and login, by the environment.
export const config = () => {
  const raw = (process.env['JIRA_URL'] ?? '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Jira: JIRA_URL is not set: it names the address of your Jira');
  const base = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const { hostname } = new URL(base);
  // Atlassian's gateway (https://api.atlassian.com/ex/jira/<cloud id>), the only address that takes an API token with scopes.
  const gateway = hostname === 'api.atlassian.com';
  const cloud = gateway || hostname.endsWith('.atlassian.net');
  const api = `${base}/rest/api/${cloud ? '3' : '2'}`;
  const token = process.env['JIRA_API_TOKEN'];
  const email = process.env['JIRA_EMAIL'];
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = cloud && email
      ? `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`
      : `Bearer ${token}`;
  }
  return { base, gateway, cloud, api, headers };
};

export const jiraIssues = (run: Run = httpRunner()): IssueProvider => {
  const http = httpClient(run, config, { etags });
  const encodeBody = (text: string, cloud: boolean) => (cloud ? markdownToAdf(text) : text);

  const getJson = <T,>(path: string, cached = false, cacheable?: (data: T) => boolean): T => http.get<T>(path, { cached, cacheable });

  // The address links lead to: the gateway serves no page, so there it is the one its site names. A write reads it first: a failure after
  // the write would have the caller write again.
  const site = (): string => {
    const { base, gateway } = config();
    if (!gateway) return base;
    const found = sites.get(base) ?? getJson<{ baseUrl: string }>('/serverInfo').baseUrl.replace(/\/+$/, '');
    sites.set(base, found);
    return found;
  };

  // Searches issues via /rest/api/3/search/jql (nextPageToken) on Cloud and /rest/api/2/search (startAt) on Data Center.
  const searchIssues = (jql: string, fields: string[], limit: number): JiraIssue[] => {
    const { cloud } = config();
    const out: JiraIssue[] = [];
    if (cloud) {
      let nextPageToken: string | undefined;
      while (out.length < limit) {
        const maxResults = Math.min(100, limit - out.length);
        const { data } = http.send<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>('POST', `/search/jql`, {
          body: { jql, maxResults, fields, ...(nextPageToken ? { nextPageToken } : {}) },
        });
        out.push(...(data.issues ?? []));
        if (data.isLast || !data.nextPageToken || !data.issues?.length) break;
        nextPageToken = data.nextPageToken;
      }
      return out.slice(0, limit);
    }
    let startAt = 0;
    while (out.length < limit) {
      const maxResults = Math.min(100, limit - out.length);
      const { data } = http.send<{ issues: JiraIssue[]; total?: number }>('POST', `/search`, {
        body: { jql, startAt, maxResults, fields },
      });
      const batch = data.issues ?? [];
      out.push(...batch);
      startAt += batch.length;
      if (!batch.length || (data.total !== undefined && out.length >= data.total)) break;
    }
    return out.slice(0, limit);
  };

  // The page of the changelog of key, URL-encoded, after its first read entries. Cloud cuts the changelog in the issue's own answer at 100
  // entries and gives all of it by page; Data Center has no such pages.
  const changelogPage = (key: string, read: number): HistoryPage<JiraHistory> => {
    const { values = [], total, isLast } = getJson<{ values?: JiraHistory[]; total?: number; isLast?: boolean }>(`/issue/${key}/changelog?startAt=${read}&maxResults=100`);
    const last = Boolean(isLast) || (total !== undefined && read + values.length >= total);
    return values.length || last ? { entries: values, last } : null;
  };

  let doneStatuses: Set<string> | undefined;
  // The labels of an issue and its events, one read where the issue's own answer holds the whole changelog.
  const readHistory = (repo: string, n: number, cached: boolean): { labels: string[]; events: IssueEvent[] } => {
    const key = encodeURIComponent(issueKey(repo, n));
    const isDone = (id: string) => (doneStatuses ??= new Set(getJson<(JiraStatus & { id: string })[]>('/status', cached).filter((s) => stateOf(s) === 'CLOSED').map((s) => s.id))).has(id);
    const { fields, changelog } = getJson<JiraIssue>(`/issue/${key}?expand=changelog&fields=labels,created,creator`, cached);
    let histories = changelog?.histories ?? [];
    let full = changelog?.total !== undefined && changelog.total <= histories.length;
    if (!full && config().cloud) {
      histories = [];
      for (let page: HistoryPage<JiraHistory>; !full && (page = changelogPage(key, histories.length));) {
        histories.push(...page.entries);
        full = page.last;
      }
    }
    const labels = fields.labels ?? [], events = changelogEvents(histories, isDone);
    return { labels, events: full && fields.created ? [...createdWith(labels, events, fields.created, userLogin(fields.creator)), ...events] : events };
  };

  const issues: IssueProvider = {
    list: (repo, { state, label, search, limit }) => {
      const base = site();
      const parts = [`project = "${escapeJql(repo)}"`];
      if (state === 'open') parts.push('statusCategory != Done');
      else if (state === 'closed') parts.push('statusCategory = Done');
      if (label !== undefined) parts.push(`labels = "${escapeJql(label)}"`);
      if (search !== undefined) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          if (parsed.inTitle && !parsed.inBody) parts.push(`summary ~ "${escapeJql(parsed.text)}"`);
          else if (parsed.inBody && !parsed.inTitle) parts.push(`description ~ "${escapeJql(parsed.text)}"`);
          else parts.push(`text ~ "${escapeJql(parsed.text)}"`);
        }
        if (parsed.authorMe) parts.push('creator = currentUser()');
        else if (parsed.author) parts.push(`creator = "${escapeJql(parsed.author)}"`);
      }
      const jql = `${parts.join(' AND ')} ORDER BY created DESC`;
      const issues = searchIssues(jql, ['summary', 'description', 'status', 'labels', 'assignee', 'created', 'updated', 'resolutiondate'], limit);
      return issues.map((i): ListedIssue => {
        const parsed = parseKey(i.key);
        return {
          number: parsed?.number ?? Number(i.id),
          title: i.fields.summary ?? '',
          state: stateOf(i.fields.status),
          body: adfToMarkdown(i.fields.description),
          url: `${base}/browse/${i.key}`,
          labels: (i.fields.labels ?? []).map((name) => ({ name })),
          assignees: [userLogin(i.fields.assignee) ?? []].flat(),
          createdAt: i.fields.created ?? '',
          updatedAt: i.fields.updated ?? '',
          closedAt: i.fields.resolutiondate ?? null,
        };
      });
    },

    inventory: (repo, state): IssueInventory => {
      let base: string;
      try { base = site(); } catch (e) { return { viewerPermission: null, complete: false, issues: [], failures: [{ at: 'serverInfo', error: firstErrorLine(e) }] }; }
      const { cloud } = config();
      const parts = [`project = "${escapeJql(repo)}"`];
      if (state === 'open') parts.push('statusCategory != Done');
      else if (state === 'closed') parts.push('statusCategory = Done');
      const jql = `${parts.join(' AND ')} ORDER BY created ASC`;
      const fields = ['summary', 'description', 'status', 'resolution', 'resolutiondate', 'labels', 'created', 'updated', 'fixVersions', 'creator', 'assignee', 'comment', 'issuelinks'];
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let complete = false;
      const append = (batch: JiraIssue[]) => {
        for (const i of batch) {
          const parsed = parseKey(i.key);
          const num = parsed?.number ?? Number(i.id);
          const commentList = i.fields.comment?.comments ?? [];
          const totalComments = i.fields.comment?.total ?? commentList.length;
          const capped = commentList.slice(0, 100);
          if (totalComments > capped.length) {
            failures.push({ at: `issue ${num}`, error: `${capped.length} of ${totalComments} comments fetched` });
          }
          let closedBy: ClosingPullRequest[] = [];
          try {
            if (mayHaveLinks(i)) closedBy = closingFromLinks(i.key, getJson<JiraRemoteLink[]>(`/issue/${encodeURIComponent(i.key)}/remotelink`));
          } catch (e) {
            failures.push({ at: `issue ${num}`, error: firstErrorLine(e) });
          }
          const assigneeLogin = userLogin(i.fields.assignee);
          issues.push({
            number: num,
            title: i.fields.summary ?? '',
            body: adfToMarkdown(i.fields.description),
            state: stateOf(i.fields.status),
            stateReason: reasonOf(i.fields),
            url: `${base}/browse/${i.key}`,
            createdAt: i.fields.created ?? '',
            updatedAt: i.fields.updated ?? '',
            closedAt: i.fields.resolutiondate ?? null,
            author: { login: userLogin(i.fields.creator) },
            labels: { nodes: (i.fields.labels ?? []).map((name) => ({ name })) },
            milestone: i.fields.fixVersions?.[0] ? { title: i.fields.fixVersions[0].name } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: {
              totalCount: totalComments,
              nodes: capped.map((c) => ({
                author: { login: userLogin(c.author) },
                body: adfToMarkdown(c.body),
                createdAt: c.created,
                url: `${base}/browse/${i.key}?focusedCommentId=${c.id}`,
              })),
            },
            closedByPullRequestsReferences: {
              nodes: closedBy.map((pr) => ({ number: pr.number, state: pr.state, mergedAt: null })),
            },
          });
        }
      };
      if (cloud) {
        let nextPageToken: string | undefined;
        for (;;) {
          const at = `page after ${nextPageToken ?? 'start'}`;
          let data: { issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean };
          try {
            data = http.send<{ issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>('POST', `/search/jql`, {
              body: { jql, maxResults: 50, fields, expand: 'changelog', ...(nextPageToken ? { nextPageToken } : {}) },
            }).data;
          } catch (e) {
            failures.push({ at, error: firstErrorLine(e) });
            break;
          }
          const batch = data.issues ?? [];
          append(batch);
          if (data.isLast || !data.nextPageToken || !batch.length) { complete = true; break; }
          if (data.nextPageToken === nextPageToken) { failures.push({ at, error: 'a next page without a new cursor' }); break; }
          nextPageToken = data.nextPageToken;
        }
      } else {
        let startAt = 0;
        for (;;) {
          const at = `page at ${startAt}`;
          let data: { issues?: JiraIssue[]; total?: number };
          try {
            data = http.send<{ issues?: JiraIssue[]; total?: number }>('POST', `/search`, {
              body: { jql, startAt, maxResults: 50, fields, expand: ['changelog'] },
            }).data;
          } catch (e) {
            failures.push({ at, error: firstErrorLine(e) });
            break;
          }
          const batch = data.issues ?? [];
          append(batch);
          startAt += batch.length;
          if (!batch.length || (data.total !== undefined && startAt >= data.total)) { complete = true; break; }
        }
      }
      return { viewerPermission: null, complete, issues, failures };
    },

    solved: (repo, numbers) => {
      const issues = new Map<number, SolvedIssue>();
      for (const n of numbers) {
        const key = issueKey(repo, n);
        try {
          const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=summary,description,labels`);
          const links = getJson<JiraRemoteLink[]>(`/issue/${encodeURIComponent(key)}/remotelink`);
          issues.set(n, { title: i.fields.summary ?? '', body: adfToMarkdown(i.fields.description), labels: i.fields.labels ?? [], closedBy: solvedFromLinks(key, links) });
        } catch (e) {
          if (!isNotFound(e)) throw e;
        }
      }
      return { repo, issues };
    },

    updatedSince: (repo, since, limit) => {
      const sinceMs = Date.parse(since);
      // Jira interprets zoneless JQL dates in the user's configured timezone (UTC-12 to UTC+14): widen the JQL bound by 14h and filter by exact instant below.
      const wideSince = Number.isNaN(sinceMs) ? since : new Date(sinceMs - 14 * 3600_000).toISOString();
      const jql = `project = "${escapeJql(repo)}" AND updated >= "${escapeJql(jqlDate(wideSince))}" ORDER BY updated DESC`;
      const base = site();
      return searchIssues(jql, ['summary', 'creator', 'labels', 'created', 'updated'], limit)
        .filter((i) => Number.isNaN(sinceMs) || !i.fields.updated || Date.parse(i.fields.updated) >= sinceMs)
        .map((i) => ({
          number: parseKey(i.key)?.number ?? Number(i.id),
          url: `${base}/browse/${i.key}`,
          createdAt: i.fields.created ?? '',
          pullRequest: false,
          title: i.fields.summary ?? '',
          user: { login: userLogin(i.fields.creator) },
          labels: i.fields.labels ?? [],
        }));
    },

    view: (repo, n) => {
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(issueKey(repo, n))}`);
      return {
        state: stateOf(i.fields.status),
        stateReason: reasonOf(i.fields),
        title: i.fields.summary ?? '',
        body: adfToMarkdown(i.fields.description),
        labels: (i.fields.labels ?? []).map((name) => ({ name })),
        milestone: i.fields.fixVersions?.[0]?.name ?? null,
        createdAt: i.fields.created ?? '',
        updatedAt: i.fields.updated ?? '',
      };
    },

    read: (repo, n) => {
      const base = site();
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(issueKey(repo, n))}?expand=changelog`);
      let { changelog } = i;
      if (config().cloud && changelog?.total !== undefined && changelog.total > changelog.histories.length) {
        changelog = { ...changelog, histories: textHistory(i.key, (read) => changelogPage(encodeURIComponent(i.key), read)) ?? [] };
      }
      // The creator never changes; the reporter is a field anyone who edits the issue sets, so a missing creator leaves no author.
      const author = userLogin(i.fields.creator);
      const parsed = parseKey(i.key);
      return {
        author,
        association: 'NONE',
        editors: textEditors(changelog),
        body: adfToMarkdown(i.fields.description),
        at: i.fields.created ?? '',
        url: `${base}/browse/${i.key}`,
        number: parsed?.number ?? n,
        title: i.fields.summary ?? '',
        state: stateOf(i.fields.status),
        labels: (i.fields.labels ?? []).map((name) => ({ name })),
        repo: i.fields.project?.key ?? parsed?.repo ?? repo,
        pullRequest: false,
      };
    },

    closing: (repo, n) => {
      const key = issueKey(repo, n);
      let i: JiraIssue;
      try { i = getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=status,labels`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const links = getJson<JiraRemoteLink[]>(`/issue/${encodeURIComponent(key)}/remotelink`);
      return { state: stateOf(i.fields.status), labels: i.fields.labels ?? [], closedBy: closingFromLinks(key, links) };
    },

    issue: (repo, n) => {
      const key = issueKey(repo, n);
      let i: JiraIssue;
      try { i = getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=status,summary,description,created,updated,labels`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const links = getJson<JiraRemoteLink[]>(`/issue/${encodeURIComponent(key)}/remotelink`);
      const closedBy = closingFromLinks(key, links).filter((pr) => pr.state !== 'CLOSED').slice(0, 50).map(({ state, isCrossRepository }) => ({ state, isCrossRepository }));
      return {
        state: stateOf(i.fields.status),
        title: i.fields.summary ?? '',
        body: adfToMarkdown(i.fields.description),
        createdAt: i.fields.created ?? '',
        updatedAt: i.fields.updated ?? '',
        labels: i.fields.labels ?? [],
        closedBy,
      };
    },

    labelled: (items) =>
      items.map(({ repo, number }): LabelHistory | null => {
        try {
          const { labels, events } = readHistory(repo, number, false);
          const added = events
            .filter((e) => e.event === 'labeled' && e.label !== null)
            .map((e) => ({ label: e.label!, labelUpdatedAt: e.at, at: e.at, actor: e.actor }))
            .slice(-50);
          return { labels, added };
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      }),

    origins: (repo, numbers) => {
      const fields = ['summary', 'description', 'creator', 'labels'];
      // Jira refuses a search for a key it does not hold and names it: the search runs again without those.
      const search = (asked: number[]): JiraIssue[] => {
        if (!asked.length) return [];
        try { return searchIssues(`key in (${asked.map((n) => `"${escapeJql(issueKey(repo, n))}"`).join(', ')})`, fields, asked.length); } catch (e) {
          const named = new Set(String(e).toUpperCase().split(/[^A-Z0-9_-]/));
          const held = asked.filter((n) => !named.has(issueKey(repo, n).toUpperCase()));
          if (!/HTTP 400/.test(String(e)) || held.length === asked.length) throw e;
          return search(held);
        }
      };
      // An issue moved to another project answers under its new key, whose number may be another issue's here.
      return new Map(search(numbers).filter((i) => parseKey(i.key)?.repo.toUpperCase() === repo.toUpperCase()).map((i) => [parseKey(i.key)!.number, { title: i.fields.summary ?? '', author: userLogin(i.fields.creator), association: 'NONE', bot: i.fields.creator?.accountType === 'app', labels: i.fields.labels ?? [], body: adfToMarkdown(i.fields.description) }]));
    },

    id: (repo, n) => getJson<{ id: string }>(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=id`).id,

    lastComment: (repo, n) => {
      const { cloud } = config();
      const encoded = encodeURIComponent(issueKey(repo, n));
      if (cloud) {
        const data = getJson<{ comments: JiraComment[] }>(`/issue/${encoded}/comment?orderBy=-created&maxResults=1`);
        return adfToMarkdown(data.comments[0]?.body);
      }
      const first = getJson<{ total: number; comments: JiraComment[] }>(`/issue/${encoded}/comment?startAt=0&maxResults=1`);
      if (first.total <= 1) return adfToMarkdown(first.comments[0]?.body);
      const last = getJson<{ comments: JiraComment[] }>(`/issue/${encoded}/comment?startAt=${first.total - 1}&maxResults=1`);
      return adfToMarkdown(last.comments.at(-1)?.body);
    },

    create: (repo, title, labels, body) => {
      const { cloud } = config();
      const base = site();
      const { issueTypes = [] } = getJson<{ issueTypes?: { id: string; name: string; subtask?: boolean; hierarchyLevel?: number }[] }>(`/project/${encodeURIComponent(repo)}`);
      // Level 0 is a standard type, above it an epic; Data Center gives no level.
      const standard = issueTypes.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
      const type = standard.find((t) => t.name === 'Task') ?? standard[0];
      if (!type) throw new Error(`Jira: project ${repo} has no standard issue type`);
      const { data } = http.send<{ key: string }>('POST', `/issue`, {
        body: {
          fields: {
            project: { key: repo },
            summary: title,
            description: encodeBody(body, cloud),
            issuetype: { id: type.id },
            ...(labels.length ? { labels } : {}),
          },
        },
      });
      return `${base}/browse/${data.key}`;
    },

    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const { cloud } = config();
      const fields: Record<string, unknown> = {};
      if (title !== undefined) fields['summary'] = title;
      if (body !== undefined) fields['description'] = encodeBody(body, cloud);
      if (milestone === null) fields['fixVersions'] = [];
      else if (milestone !== undefined) fields['fixVersions'] = [{ name: milestone }];
      const labelOps = [...addLabels.map((add) => ({ add })), ...removeLabels.map((remove) => ({ remove }))];
      const payload: Record<string, unknown> = {};
      if (Object.keys(fields).length) payload['fields'] = fields;
      if (labelOps.length) payload['update'] = { labels: labelOps };
      if (Object.keys(payload).length) http.send('PUT', `/issue/${encodeURIComponent(issueKey(repo, n))}`, { body: payload });
    },

    close: (repo, n, { reason, duplicateOf, comment }) => {
      const { cloud } = config();
      const key = issueKey(repo, n);
      const { transitions } = getJson<{ transitions: JiraTransition[] }>(`/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`);
      const ends: Reason = duplicateOf !== undefined ? 'DUPLICATE' : /^not[_ ]planned$/i.test(reason ?? '') ? 'NOT_PLANNED' : 'COMPLETED';
      const step = closingStep(transitions, ends);
      if (!step) throw new NoClosingStep(`Jira: no step closes ${key} as ${ends.toLowerCase().replace('_', ' ')}; Jira offers ${transitions.map((t) => `"${t.name}" (to "${t.to.name}")`).join(', ') || 'no step at all'}`);
      if (comment !== undefined) {
        http.send('POST', `/issue/${encodeURIComponent(key)}/comment`, { body: { body: encodeBody(comment, cloud) } });
      }
      if (duplicateOf !== undefined) {
        http.send('POST', `/issueLink`, {
          body: { type: { name: 'Duplicate' }, inwardIssue: { key }, outwardIssue: { key: issueKey(repo, duplicateOf) } },
        });
      }
      http.send('POST', `/issue/${encodeURIComponent(key)}/transitions`, {
        body: { transition: { id: step.id }, ...(step.resolution === undefined ? {} : { fields: { resolution: { name: step.resolution } } }) },
      });
    },

    reopen: (repo, n) => {
      const key = issueKey(repo, n);
      const { transitions } = getJson<{ transitions: JiraTransition[] }>(`/issue/${encodeURIComponent(key)}/transitions`);
      const target = transitions.find((t) => /reopen/i.test(t.name))
        ?? transitions.find((t) => t.to.statusCategory?.key === 'new')
        ?? transitions.find((t) => t.to.statusCategory?.key !== 'done');
      if (!target) throw new Error(`Jira: no reopen transition available for ${key}`);
      http.send('POST', `/issue/${encodeURIComponent(key)}/transitions`, { body: { transition: { id: target.id } } });
    },

    canCloseAsDuplicate: () => true,

    addLabel: (repo, n, name) => {
      http.send('PUT', `/issue/${encodeURIComponent(issueKey(repo, n))}`, { body: { update: { labels: [{ add: name }] } } });
    },

    removeLabel: (repo, n, name) => {
      const key = issueKey(repo, n);
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=labels`);
      if (!(i.fields.labels ?? []).includes(name)) throw httpError(404, `Label ${name} is not on ${key}`);
      http.send('PUT', `/issue/${encodeURIComponent(key)}`, { body: { update: { labels: [{ remove: name }] } } });
    },

    // Jira creates labels automatically when added to an issue; there is no separate label creation endpoint.
    createLabel: () => {},

    picture: () => null,

    comments: (repo, n, cached) => {
      const base = site();
      const key = issueKey(repo, n);
      const all: JiraComment[] = [];
      let startAt = 0;
      for (;;) {
        const page = getJson<{ startAt: number; maxResults: number; total: number; comments: JiraComment[] }>(
          `/issue/${encodeURIComponent(key)}/comment?startAt=${startAt}&maxResults=100`,
          cached && startAt === 0,
          (p) => p.total < 100 && p.comments.length >= p.total,
        );
        all.push(...page.comments);
        if (all.length >= page.total || !page.comments.length) break;
        startAt += page.comments.length;
      }
      return all
        .sort((a, b) => a.created.localeCompare(b.created))
        .map((c): Post => {
          const author = userLogin(c.author);
          // Jira names a comment's last editor only, not those before it, so an edited comment's editors are unknown.
          const editors = c.updated === c.created ? [] : [UNKNOWN_EDITOR];
          return { author, association: 'NONE', editors, body: adfToMarkdown(c.body), at: c.created, url: `${base}/browse/${key}?focusedCommentId=${c.id}` };
        });
    },

    comment: (repo, n, body) => {
      const { cloud } = config();
      const base = site();
      const key = issueKey(repo, n);
      const { data } = http.send<{ id: string }>('POST', `/issue/${encodeURIComponent(key)}/comment`, {
        body: { body: encodeBody(body, cloud) },
      });
      return `${base}/browse/${key}?focusedCommentId=${data.id}`;
    },

    login: () => named(userLogin(getJson<JiraUser>('/myself')), 'Jira'),
    // The project permissions of the account: administer, edit issues, comment, browse.
    viewerPermission: (repo) => {
      const { permissions } = getJson<{ permissions?: Record<string, { havePermission?: boolean }> }>(`/mypermissions?projectKey=${encodeURIComponent(repo)}&permissions=ADMINISTER_PROJECTS,EDIT_ISSUES,ADD_COMMENTS,BROWSE_PROJECTS`);
      const has = (name: string) => permissions?.[name]?.havePermission === true;
      return has('ADMINISTER_PROJECTS') ? 'ADMIN' : has('EDIT_ISSUES') ? 'WRITE' : has('ADD_COMMENTS') ? 'TRIAGE' : has('BROWSE_PROJECTS') ? 'READ' : '';
    },
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's JQL, within the project's open issues.
    triggerEvents: (...ask) => trackerEvents(() => issues, 'Jira', (repo, query) => {
      if (/\border\s+by\b/i.test(query)) throw new Error(`issue.matched: leave ORDER BY out of the JQL: ${query}`);
      const base = site();
      // A query that closes the parenthesis can reach past the project: keep the project's issues alone.
      return searchIssues(`project = "${escapeJql(repo)}" AND statusCategory != Done AND (${query}) ORDER BY updated DESC`, ['summary', 'updated'], 100)
        .filter((i) => i.key.toUpperCase().startsWith(`${repo.toUpperCase()}-`)).map((i) => {
        const n = parseKey(i.key)?.number ?? Number(i.id);
        return issueMatch(`issue:${n}`, i.fields.updated ?? '', n, i.fields.summary ?? '', `${base}/browse/${i.key}`);
      });
    })(...ask),

    events: (repo, n, cached) => readHistory(repo, n, cached).events,
    timeline: (repo, n) => readHistory(repo, n, false).events,

    // Cloud lists every label by page; Data Center's REST API lists none, so there a label exists once an issue carries it.
    labelNames: () => {
      if (!config().cloud) return null;
      const names: string[] = [];
      for (;;) {
        const page = getJson<{ values?: string[]; isLast?: boolean }>(`/label?startAt=${names.length}&maxResults=1000`);
        names.push(...(page.values ?? []));
        if (page.isLast !== false || !page.values?.length) return names;
      }
    },
    blockers: (repo, n, cached) => {
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=issuelinks`, cached);
      return (i.fields.issuelinks ?? [])
        .filter((l) => l.inwardIssue && (l.type.name.toLowerCase() === 'blocks' || /blocked by/i.test(l.type.inward ?? '')))
        .flatMap((l) => {
          const { key, fields } = l.inwardIssue!, parsed = parseKey(key), state = stateOf(fields?.status);
          // A link holds no resolution, so a closed blocker is read itself.
          return parsed ? [{ ...parsed, state, stateReason: state === 'CLOSED' ? reasonOf(getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=status,resolution,issuelinks`, cached).fields) : null }] : [];
        });
    },

    // The links whose other end is the outward issue: the ones this item blocks.
    blocking: (repo, n) => {
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=issuelinks`);
      return (i.fields.issuelinks ?? [])
        .filter((l) => l.outwardIssue && (l.type.name.toLowerCase() === 'blocks' || /^blocks$/i.test(l.type.outward ?? '')))
        .flatMap((l): Blocker[] => {
          const parsed = parseKey(l.outwardIssue!.key);
          return parsed ? [{ repo: parsed.repo, number: parsed.number, state: stateOf(l.outwardIssue!.fields?.status) }] : [];
        });
    },

    // Jira reads a new link from its inward issue to its outward one: the inward issue blocks, or duplicates, the outward issue.
    addBlocker: (repo, n, id) => {
      const blocker = /^\d+$/.test(id) ? { id } : { key: id };
      http.send('POST', `/issueLink`, {
        body: { type: { name: 'Blocks' }, inwardIssue: blocker, outwardIssue: { key: issueKey(repo, n) } },
      });
    },

    removeBlocker: (repo, n, id) => {
      const key = issueKey(repo, n);
      const i = getJson<JiraIssue>(`/issue/${encodeURIComponent(key)}?fields=issuelinks`);
      const found = (i.fields.issuelinks ?? []).find(
        (l) => l.inwardIssue && (l.type.name.toLowerCase() === 'blocks' || /blocked by/i.test(l.type.inward ?? '')) && (l.inwardIssue.id === id || l.inwardIssue.key === id),
      );
      if (!found) throw httpError(404, `Blocker ${id} is not on ${key}`);
      http.send('DELETE', `/issueLink/${encodeURIComponent(found.id)}`);
    },
  };
  return issues;
};
