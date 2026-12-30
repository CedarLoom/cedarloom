// The Azure DevOps Boards issue provider (packages/contracts/src/tracker.mts), for Azure DevOps Services and Server (_apis/wit).
// A repository is "org/project/repo" (or "org/project" / "project" when AZURE_DEVOPS_ORG_URL names the organization or collection).
import type { Blocker, ClosingPullRequest, IssueEvent, IssueInventory, IssueProvider, LabelHistory, ListedIssue, Post, SolvedIssue, SolvedPullRequest } from '@cedarloom/contracts/tracker';
import { issueMatch, trackerEvents } from '@cedarloom/providers/tracker/issue-events';
import { azureViewer } from './viewer.mts';
import { UNKNOWN_EDITOR, type Editor, type Run } from '@cedarloom/contracts/tracker';
import { type EtagCache, firstErrorLine, httpClient, httpError, httpRunner, isNotFound, parseSearch, pathBelow } from '@cedarloom/providers/tracker/http';
import { type HistoryPage, textHistory } from '@cedarloom/providers/tracker/text-history';
import { azureAccess, signedIn } from './access.mts';
import { batchVersion, commentText, commentToSend, describe, fieldText, itemVersion } from './texts.mts';
import { type AzurePr, prArtifactParts, prBaseRepo, repoForProject, targetOf, workItemIdFromUrl } from './work-item-addresses.mts';

type AzureIdentity = { displayName?: string; uniqueName?: string; id?: string } | null;
type AzureRelation = { rel: string; url: string; attributes?: Record<string, unknown> };
type AzureWorkItem = {
  id: number;
  rev?: number;
  url?: string;
  _links?: { html?: { href?: string } };
  fields: {
    'System.Title'?: string;
    'System.Description'?: string;
    'System.State'?: string;
    'System.Reason'?: string;
    'System.Tags'?: string;
    'System.TeamProject'?: string;
    'System.WorkItemType'?: string;
    'System.IterationPath'?: string;
    'System.CreatedDate'?: string;
    'System.ChangedDate'?: string;
    'Microsoft.VSTS.Common.ClosedDate'?: string;
    'System.CreatedBy'?: AzureIdentity;
    'System.AssignedTo'?: AzureIdentity;
    'System.CommentCount'?: number;
  };
  relations?: AzureRelation[];
  // The format of each large text field, markdown or html.
  multilineFieldsFormat?: Record<string, string>;
};
type AzureUpdate = {
  id: number;
  revisedDate?: string;
  revisedBy?: AzureIdentity;
  fields?: {
    'System.ChangedDate'?: { oldValue?: string; newValue?: string };
    'System.Tags'?: { oldValue?: string; newValue?: string };
    'System.State'?: { oldValue?: string; newValue?: string };
    'System.WorkItemType'?: { oldValue?: string; newValue?: string };
    'System.AssignedTo'?: { oldValue?: AzureIdentity; newValue?: AzureIdentity };
  };
};
type AzureComment = { id?: number; commentId?: number; version?: number; text: string; format?: string; createdDate: string; createdBy?: AzureIdentity; modifiedDate?: string; modifiedBy?: AzureIdentity };
type AzureRevision = { rev?: number; fields: { 'System.Title'?: string; 'System.Description'?: string; 'System.ChangedBy'?: AzureIdentity } };
type AzurePrChange = { item?: { path?: string }; changeType?: string };

const API_VERSION = '7.1';
const COMMENTS_API_VERSION = '7.1-preview.4';
const PATCH_TYPE = 'application/json-patch+json';
// A predecessor link names a work item that blocks this one, a successor link one this one blocks.
const PREDECESSOR_REL = 'System.LinkTypes.Dependency-Reverse';
const SUCCESSOR_REL = 'System.LinkTypes.Dependency-Forward';
const DUPLICATE_REL = 'System.LinkTypes.Duplicate-Reverse';
const DEFAULT_CLOSED_NAMES = ['Closed', 'Done', 'Resolved', 'Completed', 'Removed'];
const CLOSED_STATES = new Set(DEFAULT_CLOSED_NAMES.map((s) => s.toLowerCase()));

type WorkItemState = { name: string; category?: string };
type IsClosed = (state?: string, workItemType?: string) => boolean;
// The category decides; a state in Resolved, or without a category, goes by its name.
const closes = ({ name, category }: WorkItemState) => category === 'Completed' || category === 'Removed' || (category !== 'Proposed' && category !== 'InProgress' && CLOSED_STATES.has(name.toLowerCase()));
const stateOf = (wi: AzureWorkItem, isClosed: IsClosed) => (isClosed(wi.fields['System.State'], wi.fields['System.WorkItemType']) ? 'CLOSED' : 'OPEN');
const identityLogin = (id?: AzureIdentity): string | null => id?.uniqueName || id?.id || null;
const parseTags = (raw?: string): string[] => (raw ?? '').split(';').map((t) => t.trim()).filter(Boolean);
const formatTags = (tags: string[]) => tags.join('; ');
const bodyOf = (wi: AzureWorkItem): string => fieldText(wi.fields['System.Description'] ?? '', wi.multilineFieldsFormat?.['System.Description']);
const escapeWiql = (value: string) => value.replace(/'/g, "''");

function isConflict(error: unknown): boolean {
  const e = error as { status?: unknown; stderr?: unknown; message?: unknown };
  return e.status === 412 || /\bHTTP 412\b/.test(String(e.stderr ?? e.message ?? ''));
}

function updatesToEvents(updates: AzureUpdate[], isClosed: IsClosed): IssueEvent[] {
  const out: IssueEvent[] = [];
  let type: string | undefined; // the first update sets it, a later one may change it
  for (const u of updates) {
    const at = u.fields?.['System.ChangedDate']?.newValue ?? u.revisedDate ?? '';
    const actor = identityLogin(u.revisedBy);
    const tags = u.fields?.['System.Tags'];
    if (tags) {
      const before = new Set(parseTags(tags.oldValue));
      const after = new Set(parseTags(tags.newValue));
      for (const t of after) if (!before.has(t)) out.push({ event: 'labeled', label: t, actor, at });
      for (const t of before) if (!after.has(t)) out.push({ event: 'unlabeled', label: t, actor, at });
    }
    const assignee = identityLogin(u.fields?.['System.AssignedTo']?.newValue);
    if (assignee !== null) out.push({ event: 'assigned', label: null, actor, at, to: assignee });
    const typeBefore = type;
    type = u.fields?.['System.WorkItemType']?.newValue ?? type;
    const st = u.fields?.['System.State'];
    if (st?.oldValue && st.newValue && st.oldValue !== st.newValue) out.push({ event: 'moved', label: null, actor, at, to: st.newValue });
    if (st) {
      const fromClosed = isClosed(st.oldValue, typeBefore);
      const toClosed = isClosed(st.newValue, type);
      if (!fromClosed && toClosed) out.push({ event: 'closed', label: null, actor, at });
      else if (fromClosed && !toClosed && st.oldValue) out.push({ event: 'reopened', label: null, actor, at });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

// Module-level ETag cache so repeated hosted() calls share conditional GET state across watcher polls.
const etags: EtagCache = new Map();

export const azureIssues = (run: Run = httpRunner()): IssueProvider => {
  const http = httpClient(run, azureAccess, { etags, around: signedIn });

  // The accounts that changed a work item's title or description, from its revisions, numbered up to its rev;
  // unknown where they are not all read. A failed first call throws.
  const textEditors = (repo: string, { id, rev = Infinity }: AzureWorkItem): Editor[] => {
    const { base, project } = targetOf(repo);
    const page = (read: number): HistoryPage<AzureRevision> => {
      const { value } = getJson<{ value: AzureRevision[] }>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${id}/revisions?$top=200&$skip=${read}&api-version=${API_VERSION}`);
      const last = read + value.length >= rev;
      return value.length || last ? { entries: value, last } : null;
    };
    const revisions = textHistory(`${repo}#${id}`, page, page(0));
    if (!revisions) return [UNKNOWN_EDITOR];
    const sorted = revisions.toSorted((a, b) => (a.rev ?? 0) - (b.rev ?? 0));
    return sorted.slice(1).flatMap((r, i): Editor[] => (['System.Title', 'System.Description'] as const).every((f) => (r.fields[f] ?? '') === (sorted[i]?.fields[f] ?? '')) ? [] : [r.fields['System.ChangedBy'] ? { author: identityLogin(r.fields['System.ChangedBy']), association: 'NONE' } : UNKNOWN_EDITOR]);
  };

  const getJson = <T,>(url: string, cached = false, cacheable?: (data: T) => boolean): T => http.get<T>(url, { cached, cacheable });

  const patchItem = (base: string, project: string, n: number, ops: Record<string, unknown>[]) =>
    http.send<AzureWorkItem>('PATCH', `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${itemVersion()}`, {
      headers: { 'Content-Type': PATCH_TYPE },
      body: ops,
    }).data;

  const postComment = (base: string, project: string, n: number, body: string): AzureComment => {
    const { format, text } = commentToSend(body);
    return http.send<AzureComment>('POST', `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?format=${format}&api-version=${COMMENTS_API_VERSION}`, { body: { text } }).data;
  };

  // Conditions read-modify-write patches on /rev and retries on HTTP 412 conflict so concurrent edits are never overwritten.
  const patchWithRev = (base: string, project: string, n: number, expandRelations: boolean, build: (wi: AzureWorkItem) => Record<string, unknown>[] | null) => {
    const expand = expandRelations ? '$expand=relations&' : '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?${expand}api-version=${API_VERSION}`);
      const ops = build(wi);
      if (!ops || !ops.length) return;
      const guarded = wi.rev !== undefined ? [{ op: 'test', path: '/rev', value: wi.rev }, ...ops] : ops;
      try {
        patchItem(base, project, n, guarded);
        return;
      } catch (e) {
        if (wi.rev !== undefined && isConflict(e) && attempt < 2) continue;
        throw e;
      }
    }
  };

  type WorkItemType = { name: string; states: WorkItemState[] };
  const typeCache = new Map<string, WorkItemType[]>();

  // The project's work item types with their states, read once per provider instance.
  const workItemTypes = (base: string, project: string): WorkItemType[] => {
    const key = `${base}\0${project}`;
    const cached = typeCache.get(key);
    if (cached !== undefined) return cached;
    const url = `${base}/${encodeURIComponent(project)}/_apis/wit/workitemtypes`;
    // The docs define states on a listed type, but their sample answer leaves it out: such a type's states are read on their own.
    const types = (getJson<{ value?: { name: string; states?: WorkItemState[] }[] }>(`${url}?api-version=${API_VERSION}`).value ?? []).map(({ name, states }) => ({
      name,
      states: states ?? getJson<{ value?: WorkItemState[] }>(`${url}/${encodeURIComponent(name)}/states?api-version=${API_VERSION}`).value ?? [],
    }));
    typeCache.set(key, types);
    return types;
  };

  // Which states are closed for an item's own type: as a test, and as the WIQL conditions that match it.
  const closedIn = (base: string, project: string): { isClosed: IsClosed; closed: string; open: string } => {
    const types = workItemTypes(base, project);
    const typesWith = (name: string, closing: boolean) => types.filter((t) => t.states.some((s) => s.name.toLowerCase() === name.toLowerCase() && closes(s) === closing)).map((t) => t.name);
    const found = [...new Set(types.flatMap((t) => t.states).filter(closes).map((s) => s.name))];
    // A name another type keeps open, as Resolved in CMMI, closes only the types in only.
    const names = (found.length ? found : DEFAULT_CLOSED_NAMES)
      .map((name) => ({ name, only: typesWith(name, false).length ? typesWith(name, true) : null }))
      .filter(({ only }) => only?.length !== 0);
    const list = (values: string[]) => values.map((v) => `'${escapeWiql(v)}'`).join(', ');
    const everywhere = names.filter((n) => !n.only).map((n) => n.name);
    const conditions = (not: '' | 'NOT ', within: 'AND' | 'OR') => [
      ...(everywhere.length ? [`[System.State] ${not}IN (${list(everywhere)})`] : []),
      ...names.flatMap(({ name, only }) => (only ? [`([System.State] ${not}IN (${list([name])}) ${within} [System.WorkItemType] ${not}IN (${list(only)}))`] : [])),
    ];
    return {
      isClosed: (state = '', type = '') => names.some(({ name, only }) => name.toLowerCase() === state.toLowerCase() && (!only || only.some((t) => t.toLowerCase() === type.toLowerCase()))),
      closed: `(${conditions('', 'AND').join(' OR ')})`,
      open: conditions('NOT ', 'OR').join(' AND '),
    };
  };

  // Resolves a valid target state for the work item's process template (Basic, Agile, Scrum, CMMI).
  const resolveWorkflowState = (base: string, project: string, workItemType: string, wantClosed: boolean, reason?: string): string => {
    const states = workItemTypes(base, project).find((t) => t.name === workItemType)?.states ?? [];
    if (wantClosed) {
      const wantRemoved = /^not[_ ]planned$/i.test(reason ?? '');
      const pick = (wantRemoved ? states.find((s) => s.category === 'Removed') : undefined)
        ?? states.find((s) => s.category === 'Completed')
        ?? states.find(closes);
      if (!pick) throw new Error(`Azure DevOps: no closing state found for work item type ${workItemType}`);
      return pick.name;
    }
    const pick = states.find((s) => s.category === 'InProgress')
      ?? states.find((s) => s.category === 'Proposed')
      ?? states.find((s) => !closes(s));
    if (!pick) throw new Error(`Azure DevOps: no open state found for work item type ${workItemType}`);
    return pick.name;
  };

  const batchRead = (base: string, project: string, ids: number[], fields: string[], errorPolicy?: 'Omit'): AzureWorkItem[] => {
    if (!ids.length) return [];
    const byId = new Map<number, AzureWorkItem>();
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data } = http.send<{ value: (AzureWorkItem | null)[] }>('POST', `${base}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch?api-version=${batchVersion()}`, {
        body: { ids: chunk, fields, ...(errorPolicy ? { errorPolicy } : {}) },
      });
      for (const wi of data.value) if (wi) byId.set(wi.id, wi);
    }
    return ids.flatMap((id) => { const found = byId.get(id); return found ? [found] : []; });
  };

  const wiqlIds = (base: string, project: string, query: string, limit: number): number[] => {
    const { data } = http.send<{ workItems: { id: number }[] }>(
      'POST',
      `${base}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=${API_VERSION}&timePrecision=true&$top=${limit}`,
      { body: { query } },
    );
    return (data.workItems ?? []).map((w) => w.id).slice(0, limit);
  };

  const closingPrs = (base: string, relations: AzureRelation[] | undefined): ClosingPullRequest[] => {
    const out: ClosingPullRequest[] = [];
    for (const rel of relations ?? []) {
      if (rel.rel !== 'ArtifactLink') continue;
      const parts = prArtifactParts(rel.url);
      if (!parts) continue;
      const pr = getJson<AzurePr>(`${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}?api-version=${API_VERSION}`);
      const status = pr.status.toLowerCase();
      out.push({
        number: pr.pullRequestId,
        state: status === 'completed' ? 'MERGED' : status === 'abandoned' ? 'CLOSED' : 'OPEN',
        headRefName: (pr.sourceRefName ?? '').replace(/^refs\/heads\//, ''),
        headRefOid: pr.lastMergeSourceCommit?.commitId ?? '',
        isCrossRepository: Boolean(pr.forkSource),
      });
    }
    return out;
  };

  const htmlUrl = (base: string, project: string, wi: AzureWorkItem) =>
    wi['_links']?.html?.href ?? `${base}/${encodeURIComponent(project)}/_workitems/edit/${wi.id}`;

  // The work item's page at the comment; the id keeps the links of its comments apart, as issue.commented tells comments by their link.
  const commentUrl = (base: string, project: string, n: number, c: AzureComment) =>
    `${base}/${encodeURIComponent(project)}/_workitems/edit/${n}#${c.id ?? c.commentId}`;

  const readUpdates = (repo: string, n: number, cached: boolean): IssueEvent[] => {
    const { base, project } = targetOf(repo);
    const all: AzureUpdate[] = []; let page: AzureUpdate[];
    do { page = getJson<{ value?: AzureUpdate[] }>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/updates?$top=200&$skip=${all.length}&api-version=${API_VERSION}`, cached).value ?? []; all.push(...page); } while (page.length === 200 && all.length < 10_000);
    return updatesToEvents(all, closedIn(base, project).isClosed);
  };

  // The work items linked to n by rel, each with its state.
  const linked = (repo: string, n: number, rel: string, cached: boolean): Blocker[] => {
    const { base, project } = targetOf(repo);
    const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`, cached);
    const ids = (wi.relations ?? [])
      .filter((r) => r.rel === rel)
      .map((r) => workItemIdFromUrl(r.url))
      .filter((id): id is number => id !== null);
    return batchRead(base, project, ids, ['System.State', 'System.WorkItemType', 'System.TeamProject']).map((b): Blocker => {
      const bProject = b.fields['System.TeamProject'] ?? project;
      return {
        repo: repoForProject(repo, b.fields['System.TeamProject']),
        number: b.id,
        state: stateOf(b, closedIn(base, bProject).isClosed),
      };
    });
  };

  const issues: IssueProvider = {
    list: (repo, { state, label, search, limit }) => {
      const { base, project } = targetOf(repo);
      const { isClosed, closed: closedClause, open: openClause } = closedIn(base, project);
      const clauses = [`[System.TeamProject] = '${escapeWiql(project)}'`];
      if (state === 'open') clauses.push(openClause);
      else if (state === 'closed') clauses.push(closedClause);
      if (label !== undefined) clauses.push(`[System.Tags] CONTAINS '${escapeWiql(label)}'`);
      if (search !== undefined) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          const esc = escapeWiql(parsed.text);
          if (parsed.inTitle && !parsed.inBody) clauses.push(`[System.Title] CONTAINS '${esc}'`);
          else if (parsed.inBody && !parsed.inTitle) clauses.push(`[System.Description] CONTAINS '${esc}'`);
          else clauses.push(`([System.Title] CONTAINS '${esc}' OR [System.Description] CONTAINS '${esc}')`);
        }
        if (parsed.authorMe) clauses.push('[System.CreatedBy] = @Me');
        else if (parsed.author) clauses.push(`[System.CreatedBy] CONTAINS '${escapeWiql(parsed.author)}'`);
      }
      const query = `SELECT [System.Id] FROM WorkItems WHERE ${clauses.join(' AND ')} ORDER BY [System.CreatedDate] DESC`;
      const ids = wiqlIds(base, project, query, limit);
      const items = batchRead(base, project, ids, ['System.Title', 'System.Description', 'System.State', 'System.WorkItemType', 'System.Tags', 'System.AssignedTo', 'System.CreatedDate', 'System.ChangedDate', 'Microsoft.VSTS.Common.ClosedDate']);
      return items.map((wi): ListedIssue => ({
        number: wi.id,
        title: wi.fields['System.Title'] ?? '',
        state: stateOf(wi, isClosed),
        body: bodyOf(wi),
        url: htmlUrl(base, project, wi),
        labels: parseTags(wi.fields['System.Tags']).map((name) => ({ name })),
        assignees: [identityLogin(wi.fields['System.AssignedTo']) ?? []].flat(),
        createdAt: wi.fields['System.CreatedDate'] ?? '',
        updatedAt: wi.fields['System.ChangedDate'] ?? '',
        closedAt: wi.fields['Microsoft.VSTS.Common.ClosedDate'] ?? null,
      }));
    },

    inventory: (repo, state): IssueInventory => {
      const { base, project } = targetOf(repo);
      const { isClosed, closed: closedClause, open: openClause } = closedIn(base, project);
      const clauses = [`[System.TeamProject] = '${escapeWiql(project)}'`];
      if (state === 'open') clauses.push(openClause);
      else if (state === 'closed') clauses.push(closedClause);
      const query = `SELECT [System.Id] FROM WorkItems WHERE ${clauses.join(' AND ')} ORDER BY [System.CreatedDate] ASC`;
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let ids: number[];
      try {
        const { data } = http.send<{ workItems?: { id: number }[] }>(
          'POST',
          `${base}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=${API_VERSION}&timePrecision=true`,
          { body: { query } },
        );
        ids = (data.workItems ?? []).map((w) => w.id);
      } catch (e) {
        failures.push({ at: 'wiql', error: firstErrorLine(e) });
        return { viewerPermission: null, complete: false, issues, failures };
      }
      let complete = true;
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        let batch: AzureWorkItem[];
        try {
          const { data } = http.send<{ value: AzureWorkItem[] }>(
            'POST',
            `${base}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch?api-version=${batchVersion()}`,
            { body: { ids: chunk, $expand: 'relations' } },
          );
          const byId = new Map(data.value.map((wi) => [wi.id, wi]));
          batch = chunk.flatMap((id) => { const found = byId.get(id); return found ? [found] : []; });
        } catch (e) {
          failures.push({ at: `batch ${i}`, error: firstErrorLine(e) });
          complete = false;
          break;
        }
        for (const wi of batch) {
          const closed = stateOf(wi, isClosed) === 'CLOSED';
          const hasDup = (wi.relations ?? []).some((r) => r.rel === DUPLICATE_REL);
          const reason = wi.fields['System.Reason'] ?? '';
          const stateReason = !closed ? null : hasDup || /duplicate/i.test(reason) ? 'DUPLICATE' : /cut|obsolete|won'?t|removed/i.test(reason) ? 'NOT_PLANNED' : 'COMPLETED';
          let commentNodes: { author: { login: string | null }; body: string; createdAt: string; url: string }[] = [];
          let totalComments = 0;
          try {
            const all: AzureComment[] = [];
            let token: string | undefined;
            // A work item that does not tell its count is asked.
            while (wi.fields['System.CommentCount'] !== 0) {
              const q = `api-version=${COMMENTS_API_VERSION}${token ? `&continuationToken=${encodeURIComponent(token)}` : ''}`;
              const page = getJson<{ comments?: AzureComment[]; continuationToken?: string }>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${wi.id}/comments?${q}`);
              all.push(...(page.comments ?? []));
              if (!page.continuationToken) break;
              token = page.continuationToken;
            }
            all.sort((a, b) => a.createdDate.localeCompare(b.createdDate));
            totalComments = all.length;
            if (all.length > 100) failures.push({ at: `issue ${wi.id}`, error: `100 of ${all.length} comments fetched` });
            commentNodes = all.slice(0, 100).map((c) => ({
              author: { login: identityLogin(c.createdBy) },
              body: commentText(c),
              createdAt: c.createdDate,
              url: commentUrl(base, project, wi.id, c),
            }));
          } catch (e) {
            failures.push({ at: `issue ${wi.id}`, error: firstErrorLine(e) });
          }
          let closedBy: { number: number; url?: string; state: string; mergedAt: string | null }[] = [];
          try {
            closedBy = [];
            for (const rel of wi.relations ?? []) {
              if (rel.rel !== 'ArtifactLink') continue;
              const parts = prArtifactParts(rel.url);
              if (!parts) continue;
              const pr = getJson<AzurePr>(`${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}?api-version=${API_VERSION}`);
              const status = pr.status.toLowerCase();
              closedBy.push({
                number: pr.pullRequestId,
                ...(pr.url ? { url: pr.url } : {}),
                state: status === 'completed' ? 'MERGED' : status === 'abandoned' ? 'CLOSED' : 'OPEN',
                mergedAt: status === 'completed' ? (pr.closedDate ?? null) : null,
              });
            }
          } catch (e) {
            failures.push({ at: `issue ${wi.id}`, error: firstErrorLine(e) });
          }
          const assigneeLogin = identityLogin(wi.fields['System.AssignedTo']);
          issues.push({
            number: wi.id,
            title: wi.fields['System.Title'] ?? '',
            body: bodyOf(wi),
            state: closed ? 'CLOSED' : 'OPEN',
            stateReason,
            url: htmlUrl(base, project, wi),
            createdAt: wi.fields['System.CreatedDate'] ?? '',
            updatedAt: wi.fields['System.ChangedDate'] ?? '',
            closedAt: wi.fields['Microsoft.VSTS.Common.ClosedDate'] ?? null,
            author: { login: identityLogin(wi.fields['System.CreatedBy']) },
            labels: { nodes: parseTags(wi.fields['System.Tags']).map((name) => ({ name })) },
            milestone: wi.fields['System.IterationPath'] ? { title: wi.fields['System.IterationPath'] } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: { totalCount: totalComments, nodes: commentNodes },
            closedByPullRequestsReferences: { nodes: closedBy },
          });
        }
      }
      return { viewerPermission: null, complete, issues, failures };
    },

    solved: (repo, numbers) => {
      const { base, project } = targetOf(repo);
      const issues = new Map<number, SolvedIssue>();
      for (const n of numbers) {
        let wi: AzureWorkItem;
        try { wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${itemVersion()}`); } catch (e) {
          if (isNotFound(e)) continue;
          throw e;
        }
        const closedBy: SolvedPullRequest[] = [];
        for (const rel of wi.relations ?? []) {
          if (rel.rel !== 'ArtifactLink') continue;
          const parts = prArtifactParts(rel.url);
          if (!parts) continue;
          const prBase = `${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}`;
          const pr = getJson<AzurePr>(`${prBase}?api-version=${API_VERSION}`);
          const iters = getJson<{ value?: { id: number }[] }>(`${prBase}/iterations?api-version=${API_VERSION}`);
          const latestIter = iters.value?.at(-1)?.id;
          const changePage = latestIter !== undefined
            ? getJson<{ changeEntries?: AzurePrChange[]; nextTop?: number }>(`${prBase}/iterations/${latestIter}/changes?$top=100&api-version=${API_VERSION}`)
            : { changeEntries: [] };
          const changes = changePage.changeEntries ?? [];
          const merged = pr.status.toLowerCase() === 'completed';
          closedBy.push({
            title: pr.title ?? '',
            merged,
            mergedAt: merged ? (pr.closedDate ?? null) : null,
            baseRefOid: pr.lastMergeTargetCommit?.commitId ?? '',
            mergeCommit: pr.lastMergeCommit?.commitId ?? null,
            baseRepository: prBaseRepo(repo, pr),
            changedFiles: changePage.nextTop ? changes.length + 1 : changes.length,
            files: changes.slice(0, 100).map((c) => ({
              path: (c.item?.path ?? '').replace(/^\/+/, ''),
              deleted: String(c.changeType ?? '').toLowerCase() === 'delete',
            })),
          });
        }
        issues.set(n, { title: wi.fields['System.Title'] ?? '', body: bodyOf(wi), labels: parseTags(wi.fields['System.Tags']), closedBy });
      }
      return { repo, issues };
    },

    updatedSince: (repo, since, limit) => {
      const { base, project } = targetOf(repo);
      const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escapeWiql(project)}' AND [System.ChangedDate] >= '${escapeWiql(since)}' ORDER BY [System.ChangedDate] DESC`;
      const ids = wiqlIds(base, project, query, limit);
      return batchRead(base, project, ids, ['System.Title', 'System.CreatedBy', 'System.Tags', 'System.CreatedDate']).map((wi) => ({
        number: wi.id,
        url: htmlUrl(base, project, wi),
        createdAt: wi.fields['System.CreatedDate'] ?? '',
        pullRequest: false,
        title: wi.fields['System.Title'] ?? '',
        user: { login: identityLogin(wi.fields['System.CreatedBy']) },
        labels: parseTags(wi.fields['System.Tags']),
      }));
    },

    view: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${itemVersion()}`);
      const closed = stateOf(wi, closedIn(base, project).isClosed) === 'CLOSED';
      const hasDup = (wi.relations ?? []).some((r) => r.rel === DUPLICATE_REL);
      const reason = wi.fields['System.Reason'] ?? '';
      const stateReason = !closed ? null : hasDup || /duplicate/i.test(reason) ? 'DUPLICATE' : /cut|obsolete|won'?t|removed/i.test(reason) ? 'NOT_PLANNED' : 'COMPLETED';
      return {
        state: closed ? 'CLOSED' : 'OPEN',
        stateReason,
        title: wi.fields['System.Title'] ?? '',
        body: bodyOf(wi),
        labels: parseTags(wi.fields['System.Tags']).map((name) => ({ name })),
        milestone: wi.fields['System.IterationPath'] ?? null,
        createdAt: wi.fields['System.CreatedDate'] ?? '',
        updatedAt: wi.fields['System.ChangedDate'] ?? '',
      };
    },

    read: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${itemVersion()}`);
      const author = identityLogin(wi.fields['System.CreatedBy']);
      return {
        author,
        association: 'NONE',
        editors: textEditors(repo, wi),
        body: bodyOf(wi),
        at: wi.fields['System.CreatedDate'] ?? '',
        url: htmlUrl(base, project, wi),
        number: wi.id,
        title: wi.fields['System.Title'] ?? '',
        state: stateOf(wi, closedIn(base, project).isClosed),
        labels: parseTags(wi.fields['System.Tags']).map((name) => ({ name })),
        repo,
        pullRequest: false,
      };
    },

    closing: (repo, n) => {
      const { base, project } = targetOf(repo);
      let wi: AzureWorkItem;
      try { wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      return { state: stateOf(wi, closedIn(base, project).isClosed), labels: parseTags(wi.fields['System.Tags']), closedBy: closingPrs(base, wi.relations) };
    },

    issue: (repo, n) => {
      const { base, project } = targetOf(repo);
      let wi: AzureWorkItem;
      try { wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${itemVersion()}`); } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const prs = closingPrs(base, wi.relations).filter((pr) => pr.state !== 'CLOSED').slice(0, 50);
      return {
        state: stateOf(wi, closedIn(base, project).isClosed),
        title: wi.fields['System.Title'] ?? '',
        body: bodyOf(wi),
        createdAt: wi.fields['System.CreatedDate'] ?? '',
        updatedAt: wi.fields['System.ChangedDate'] ?? '',
        labels: parseTags(wi.fields['System.Tags']),
        closedBy: prs.map(({ state, isCrossRepository }) => ({ state, isCrossRepository })),
      };
    },

    labelled: (items) =>
      items.map(({ repo, number }): LabelHistory | null => {
        const { base, project } = targetOf(repo);
        let wi: AzureWorkItem;
        try { wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${number}?api-version=${API_VERSION}`); } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
        const added = readUpdates(repo, number, false)
          .filter((e) => e.event === 'labeled' && e.label !== null)
          .slice(-50)
          .map((e) => ({ label: e.label!, labelUpdatedAt: e.at, at: e.at, actor: e.actor }));
        return { labels: parseTags(wi.fields['System.Tags']), added };
      }),

    origins: (repo, numbers) => {
      const { base, project } = targetOf(repo);
      return new Map(batchRead(base, project, numbers, ['System.Title', 'System.Description', 'System.CreatedBy', 'System.Tags'], 'Omit').map((wi) => {
        const author = identityLogin(wi.fields['System.CreatedBy']);
        return [wi.id, { title: wi.fields['System.Title'] ?? '', author, association: null, bot: /\[bot\]$/i.test(author ?? ''), labels: parseTags(wi.fields['System.Tags']), body: bodyOf(wi) }];
      }));
    },

    id: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      return String(wi.id);
    },

    lastComment: (repo, n) => {
      const { base, project } = targetOf(repo);
      const data = getJson<{ comments: AzureComment[] }>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?order=desc&$top=1&api-version=${COMMENTS_API_VERSION}`);
      const [last] = data.comments ?? [];
      return last ? commentText(last) : '';
    },

    create: (repo, title, labels, body) => {
      const { base, project } = targetOf(repo);
      const ops: Record<string, unknown>[] = [
        { op: 'add', path: '/fields/System.Title', value: title },
        ...describe(body),
      ];
      if (labels.length) ops.push({ op: 'add', path: '/fields/System.Tags', value: formatTags(labels) });
      // The type differs by process template: Issue (Basic), User Story (Agile), Product Backlog Item (Scrum), Requirement (CMMI).
      const { defaultWorkItemType } = getJson<{ defaultWorkItemType: { name: string } }>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitemtypecategories/Microsoft.RequirementCategory?api-version=${API_VERSION}`);
      const { data } = http.send<AzureWorkItem>('POST', `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/$${encodeURIComponent(defaultWorkItemType.name)}?api-version=${itemVersion()}`, {
        headers: { 'Content-Type': PATCH_TYPE },
        body: ops,
      });
      return htmlUrl(base, project, data);
    },

    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const { base, project } = targetOf(repo);
      const staticOps: Record<string, unknown>[] = [];
      if (title !== undefined) staticOps.push({ op: 'add', path: '/fields/System.Title', value: title });
      if (body !== undefined) staticOps.push(...describe(body));
      if (milestone !== undefined) staticOps.push(milestone === null ? { op: 'remove', path: '/fields/System.IterationPath' } : { op: 'add', path: '/fields/System.IterationPath', value: milestone });
      if (addLabels.length || removeLabels.length) {
        patchWithRev(base, project, n, false, (wi) => {
          const removeLower = new Set(removeLabels.map((l) => l.toLowerCase()));
          const next = parseTags(wi.fields['System.Tags']).filter((t) => !removeLower.has(t.toLowerCase()));
          for (const l of addLabels) if (!next.some((t) => t.toLowerCase() === l.toLowerCase())) next.push(l);
          // add only adds to the tags there are; replace needs a value to replace.
          return [...staticOps, { op: wi.fields['System.Tags'] ? 'replace' : 'add', path: '/fields/System.Tags', value: formatTags(next) }];
        });
      } else if (staticOps.length) {
        patchItem(base, project, n, staticOps);
      }
    },

    close: (repo, n, { reason, duplicateOf, comment }) => {
      const { base, project } = targetOf(repo);
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      const workItemType = wi.fields['System.WorkItemType'] ?? '';
      const targetState = resolveWorkflowState(base, project, workItemType, true, reason);
      if (comment !== undefined) postComment(base, project, n, comment);
      const ops: Record<string, unknown>[] = [{ op: 'add', path: '/fields/System.State', value: targetState }];
      if (duplicateOf !== undefined) {
        ops.push({ op: 'add', path: '/relations/-', value: { rel: DUPLICATE_REL, url: `${base}/${encodeURIComponent(project)}/_apis/wit/workItems/${duplicateOf}` } });
      } else if (/^not[_ ]planned$/i.test(reason ?? '') && targetState.toLowerCase() !== 'removed') {
        ops.push({ op: 'add', path: '/fields/System.Reason', value: 'Obsolete' });
      }
      patchItem(base, project, n, ops);
    },

    reopen: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson<AzureWorkItem>(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      const workItemType = wi.fields['System.WorkItemType'] ?? '';
      const targetState = resolveWorkflowState(base, project, workItemType, false);
      patchItem(base, project, n, [{ op: 'add', path: '/fields/System.State', value: targetState }]);
    },

    canCloseAsDuplicate: () => true,

    addLabel: (repo, n, name) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, false, (wi) => {
        const tags = parseTags(wi.fields['System.Tags']);
        if (!tags.some((t) => t.toLowerCase() === name.toLowerCase())) tags.push(name);
        return [{ op: 'add', path: '/fields/System.Tags', value: formatTags(tags) }];
      });
    },

    removeLabel: (repo, n, name) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, false, (wi) => {
        const tags = parseTags(wi.fields['System.Tags']);
        const next = tags.filter((t) => t.toLowerCase() !== name.toLowerCase());
        if (next.length === tags.length) throw httpError(404, `Tag ${name} is not on work item ${n}`);
        return [{ op: 'replace', path: '/fields/System.Tags', value: formatTags(next) }];
      });
    },

    // Azure Boards creates tags automatically when added to System.Tags.
    createLabel: () => {},

    picture: (repo, link) => {
      const { base, project } = targetOf(repo);
      // A link without the host still holds the organization, a part of base.
      const id = /^\/(?:[^/?#]+\/)?_apis\/wit\/attachments\/([0-9a-f-]{36})(?:\?|$)/i.exec(pathBelow(base, link.startsWith('/') ? `${new URL(base).origin}${link}` : link) ?? '')?.[1];
      return id ? { url: `${base}/${encodeURIComponent(project)}/_apis/wit/attachments/${id}?api-version=${API_VERSION}`, headers: azureAccess().headers } : null;
    },

    comments: (repo, n, cached) => {
      const { base, project } = targetOf(repo);
      const all: AzureComment[] = [];
      let token: string | undefined;
      for (;;) {
        const q = `api-version=${COMMENTS_API_VERSION}${token ? `&continuationToken=${encodeURIComponent(token)}` : ''}`;
        const url = `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?${q}`;
        const page = getJson<{ comments?: AzureComment[]; continuationToken?: string }>(
          url,
          cached && token === undefined,
          (p) => !p.continuationToken,
        );
        all.push(...(page.comments ?? []));
        if (!page.continuationToken) break;
        token = page.continuationToken;
      }
      return all
        .sort((a, b) => a.createdDate.localeCompare(b.createdDate))
        .map((c): Post => {
          const author = identityLogin(c.createdBy);
          const edited = c.modifiedDate !== c.createdDate || (c.version ?? 1) > 1;
          // It names the last editor only: of a comment's first edit, its second version, the only one.
          const editors = edited ? [c.modifiedBy && c.version === 2 ? { author: identityLogin(c.modifiedBy), association: 'NONE' } : UNKNOWN_EDITOR] : [];
          return { author, association: 'NONE', editors, body: commentText(c), at: c.createdDate, url: commentUrl(base, project, n, c) };
        });
    },

    comment: (repo, n, body) => {
      const { base, project } = targetOf(repo);
      return commentUrl(base, project, n, postComment(base, project, n, body));
    },

    ...azureViewer(getJson, targetOf, identityLogin, () => issues),
    triggerEvents: (...ask) => trackerEvents(() => issues, 'Azure DevOps', (repo, query) => { // a query that closes the parenthesis reaches past the project and its open items: the read is filtered
      if (/\border\s+by\b/i.test(query)) throw new Error(`issue.matched: leave ORDER BY out of the WIQL: ${query}`);
      const { base, project } = targetOf(repo), { isClosed, open } = closedIn(base, project);
      return batchRead(base, project, wiqlIds(base, project, `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escapeWiql(project)}' AND ${open} AND (${query}) ORDER BY [System.ChangedDate] DESC`, 100), ['System.Title', 'System.TeamProject', 'System.State', 'System.WorkItemType', 'System.ChangedDate'])
        .filter((wi) => wi.fields['System.TeamProject']?.toLowerCase() === project.toLowerCase() && stateOf(wi, isClosed) === 'OPEN').map((wi) => issueMatch(`issue:${wi.id}`, wi.fields['System.ChangedDate'] ?? '', wi.id, wi.fields['System.Title'] ?? '', htmlUrl(base, project, wi)));
    })(...ask),

    events: (repo, n, cached) => readUpdates(repo, n, cached),
    timeline: (repo, n) => readUpdates(repo, n, false),

    // The project's tags: the docs give a bare list, one wrapped in value, and a list of such wrappers.
    labelNames: (repo) => {
      const { base, project } = targetOf(repo);
      type Tag = { name: string } | { value?: { name: string }[] };
      const read = getJson<Tag | Tag[]>(`${base}/${encodeURIComponent(project)}/_apis/wit/tags?api-version=${API_VERSION}`);
      return (Array.isArray(read) ? read : [read]).flatMap((t) => ('name' in t ? [t.name] : (t.value ?? []).map((v) => v.name)));
    },
    blockers: (repo, n, cached) => linked(repo, n, PREDECESSOR_REL, cached),
    blocking: (repo, n) => linked(repo, n, SUCCESSOR_REL, false),

    addBlocker: (repo, n, id) => {
      const { base, project } = targetOf(repo);
      const url = /^https?:\/\//i.test(id) ? id : `${base}/${encodeURIComponent(project)}/_apis/wit/workItems/${id}`;
      patchItem(base, project, n, [{ op: 'add', path: '/relations/-', value: { rel: PREDECESSOR_REL, url } }]);
    },

    removeBlocker: (repo, n, id) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, true, (wi) => {
        const idx = (wi.relations ?? []).findIndex((r) => r.rel === PREDECESSOR_REL && (r.url === id || String(workItemIdFromUrl(r.url)) === id));
        if (idx < 0) throw httpError(404, `Blocker ${id} is not on work item ${n}`);
        return [{ op: 'remove', path: `/relations/${idx}` }];
      });
    },
  };
  return issues;
};
