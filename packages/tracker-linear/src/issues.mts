// The Linear issue provider (packages/contracts/src/tracker.mts), over Linear's GraphQL API (https://linear.app/developers/graphql).
// A repository is a Linear team key (for example ENG); issues are addressed as <TEAM>-<n>.
import type { Run } from '@cedarloom/contracts/tracker';
import type { Blocker, ClosingPullRequest, IssueEvent, IssueInventory, IssueProvider, LabelHistory, ListedIssue, Post, SolvedIssue, SolvedPullRequest, UpdatedIssue } from '@cedarloom/contracts/tracker';
import { createdWith, issueMatch, trackerEvents } from '@cedarloom/providers/tracker/issue-events';
import { named, questionReadOf } from '@cedarloom/providers/tracker/question-read';
import { UNKNOWN_EDITOR, type Editor } from '@cedarloom/contracts/tracker';
import { type Access, firstErrorLine, httpClient, httpError, httpRunner, parseSearch } from '@cedarloom/providers/tracker/http';

type LinearUser = { displayName?: string | null; name?: string | null; email?: string | null; admin?: boolean | null } | null;
type LinearState = { id: string; name: string; type: string };
type LinearLabel = { id: string; name: string; updatedAt?: string };
type LinearAttachment = { sourceType?: string | null; url: string; metadata?: Record<string, unknown> | null };
type LinearIssue = {
  id: string;
  number: number;
  title: string;
  description?: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  canceledAt?: string | null;
  state: LinearState;
  creator?: LinearUser;
  botActor?: { name?: string | null; userDisplayName?: string | null } | null;
  assignee?: LinearUser;
  team?: { id: string; key: string } | null;
  projectMilestone?: { id: string; name: string } | null;
  labels?: { nodes: LinearLabel[] };
  comments?: { nodes: LinearComment[]; pageInfo?: { hasNextPage: boolean } };
  attachments?: { nodes: LinearAttachment[] };
  history?: { nodes: { updatedAt: string; fromTitle?: string | null; toTitle?: string | null; updatedDescription?: boolean | null; actor?: LinearUser; actorId?: string | null; actors?: LinearUser[] | null; descriptionUpdatedBy?: LinearUser[] | null }[]; pageInfo?: { hasNextPage: boolean } };
};
type Changed = { nodes: { updatedAt: string }[] };
// An issue's last change, with its newest comment and attachment, which its history does not hold.
type LinearChanges = { createdAt: string; updatedAt: string; comments?: Changed; attachments?: Changed };
type LinearLabelled = LinearChanges & { creator?: LinearUser; labels?: { nodes: { name: string; updatedAt?: string }[] } };
type LinearHistory = {
  createdAt: string;
  updatedAt: string;
  actor?: LinearUser;
  fromState?: { type: string } | null;
  toState?: { type: string; name?: string } | null;
  toAssignee?: LinearUser | null;
  addedLabels?: { name: string; updatedAt?: string }[] | null;
  removedLabels?: { name: string }[] | null;
};
type LinearComment = { body: string; createdAt: string; editedAt?: string | null; url: string; user?: LinearUser };
type LinearRelation = { id: string; type: string; issue: { id: string; number: number; state: { type: string; name: string }; team: { key: string } } };
type GraphqlResponse<T> = { data?: T | null; errors?: { message?: string; extensions?: { code?: string } }[] };

const CLOSED_TYPES = new Set(['completed', 'canceled', 'duplicate']);
const stateOf = (type: string) => (CLOSED_TYPES.has(type) ? 'CLOSED' : 'OPEN');
const reasonOf = (state: { type: string; name: string }): string | null =>
  state.type === 'completed' ? 'COMPLETED' : state.type === 'duplicate' || (state.type === 'canceled' && /duplicate/i.test(state.name)) ? 'DUPLICATE' : state.type === 'canceled' ? 'NOT_PLANNED' : null;
// A user's email: unique to one account, where a display name is a nickname any member sets.
const userLogin = (user?: LinearUser): string | null => user?.email || null;
const associationOf = (user?: LinearUser): string => (user?.admin ? 'OWNER' : 'NONE');
// Whether a history entry changed the title.
const retitled = (h: { fromTitle?: string | null; toTitle?: string | null }) => typeof h.fromTitle === 'string' || typeof h.toTitle === 'string';
// Linear writes an issue and the entry or comment of the same change apart: times this close are one change.
const SAME_CHANGE = 5000;
// Whether an issue changed last by something neither its history nor a comment or attachment tells: Linear records no change of the
// first three minutes (https://linear.app/docs/creating-issues), and any member may have made it. A time that is missing counts as such a change.
// shortcut: a later change that is told hides one that is not, as Linear gives the last update alone; compare the saved versions of the
// description (documentContentHistory) once they are out of alpha.
const unrecorded = ({ createdAt, updatedAt, comments, attachments }: LinearChanges, history: { updatedAt: string }[]) =>
  !(Date.parse(updatedAt) <= Math.max(...[createdAt, ...[...history, ...(comments?.nodes ?? []), ...(attachments?.nodes ?? [])].map((c) => c.updatedAt)].map(Date.parse)) + SAME_CHANGE);
// The accounts that changed an issue's title or description, from its history; unknown where the history is cut short, an entry names
// none or a change is unrecorded. A comment's edit names no account, so an edited comment counts as unknown.
const textEditors = (issue: LinearIssue & LinearChanges): Editor[] => {
  const { history } = issue;
  if (!history || history.pageInfo?.hasNextPage !== false || unrecorded(issue, history.nodes)) return [UNKNOWN_EDITOR];
  return history.nodes.filter((h) => h.updatedDescription || retitled(h)).flatMap((h): Editor[] => {
    // A grouped entry credits its edits to descriptionUpdatedBy; actor and actors may name only the last of them, so all count.
    const who = [...(h.descriptionUpdatedBy ?? []), ...(h.actors ?? []), ...(h.actor ? [h.actor] : [])];
    // An actor the API no longer shows (a deleted account) leaves its id without a user.
    // descriptionUpdatedBy names no title's editor: a title change needs an actor.
    const hidden: Editor[] = (h.actorId && !h.actor) || (retitled(h) && !h.actor && !h.actors?.length) ? [UNKNOWN_EDITOR] : [];
    return who.length || hidden.length ? [...hidden, ...who.map((u) => ({ author: userLogin(u), association: associationOf(u) }))] : [UNKNOWN_EDITOR];
  });
};
const issueKey = (repo: string, n: number) => `${repo}-${n}`;
const isMissing = (errors?: { message?: string }[]) => (errors ?? []).some((e) => /entity not found/i.test(e.message ?? ''));

// The GraphQL endpoint and its login: an OAuth token goes as a bearer, an API key as it is.
const access = (): Access => {
  const host = (process.env['LINEAR_HOST'] || 'api.linear.app').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const key = process.env['LINEAR_API_KEY'];
  return { api: `https://${host}/graphql`, headers: key ? { Authorization: key.startsWith('lin_oauth_') ? `Bearer ${key}` : key } : {} };
};

// The repository and number of the pull request a link leads to, null for another link: GitHub's /pull/<n>, GitLab's /-/merge_requests/<n>
// below a project in any group, and Gitea's and Forgejo's /pulls/<n>, whose instance may be served under a path of its own.
function pullLink(url: string): { repo: string; number: number } | null {
  const [, github, gitlab, gitea, n] = /^https?:\/\/[^/?#]+\/(?:([^/?#]+\/[^/?#]+)\/pull|([^?#]+?)\/-\/merge_requests|(?:[^?#]+\/)?([^/?#]+\/[^/?#]+)\/pulls)\/(\d+)(?:[/?#]|$)/.exec(url) ?? [];
  const repo = github ?? gitlab ?? gitea, number = Number(n);
  return repo !== undefined && Number.isSafeInteger(number) && number > 0 ? { repo, number } : null;
}

// Converts a pull request attachment into a ClosingPullRequest, or null for non-PR attachments.
// shortcut: a link Linear keeps no status of counts as open, ask its forge once such links hold tickets back.
function closingPr(attachment: LinearAttachment): ClosingPullRequest | null {
  const link = pullLink(attachment.url);
  if (!link) return null;
  const meta = attachment.metadata ?? {};
  const rawStatus = String(meta['status'] ?? 'open').toLowerCase();
  const state = rawStatus === 'merged' ? 'MERGED' : rawStatus === 'closed' ? 'CLOSED' : 'OPEN';
  return {
    number: link.number,
    state,
    headRefName: typeof meta['branch'] === 'string' ? meta['branch'] : '',
    headRefOid: typeof meta['headSha'] === 'string' ? meta['headSha'] : '',
    isCrossRepository: Boolean(meta['isCrossRepository']),
  };
}

// Converts a pull request attachment into a SolvedPullRequest, or null for non-PR attachments.
function solvedAttachment(attachment: LinearAttachment): SolvedPullRequest | null {
  const link = pullLink(attachment.url);
  if (!link) return null;
  const meta = attachment.metadata ?? {};
  const rawStatus = String(meta['status'] ?? 'open').toLowerCase();
  const merged = rawStatus === 'merged';
  return {
    title: typeof meta['title'] === 'string' ? meta['title'] : '',
    merged,
    mergedAt: typeof meta['mergedAt'] === 'string' ? meta['mergedAt'] : null,
    baseRefOid: typeof meta['baseSha'] === 'string' ? meta['baseSha'] : '',
    mergeCommit: typeof meta['mergeCommitSha'] === 'string' ? meta['mergeCommitSha'] : null,
    baseRepository: link.repo,
    changedFiles: typeof meta['changedFiles'] === 'number' ? meta['changedFiles'] : 0,
    files: [],
  };
}

// Converts Linear history entries into chronological IssueEvents.
function historyEvents(nodes: LinearHistory[]): IssueEvent[] {
  const sorted = [...nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const out: IssueEvent[] = [];
  for (const h of sorted) {
    const actor = userLogin(h.actor);
    for (const label of h.addedLabels ?? []) out.push({ event: 'labeled', label: label.name, actor, at: h.createdAt });
    for (const label of h.removedLabels ?? []) out.push({ event: 'unlabeled', label: label.name, actor, at: h.createdAt });
    const assignee = userLogin(h.toAssignee ?? undefined);
    if (assignee !== null) out.push({ event: 'assigned', label: null, actor, at: h.createdAt, to: assignee });
    if (h.fromState && h.toState?.name) out.push({ event: 'moved', label: null, actor, at: h.createdAt, to: h.toState.name });
    if (h.fromState && h.toState) {
      const fromClosed = CLOSED_TYPES.has(h.fromState.type);
      const toClosed = CLOSED_TYPES.has(h.toState.type);
      if (!fromClosed && toClosed) out.push({ event: 'closed', label: null, actor, at: h.createdAt });
      else if (fromClosed && !toClosed) out.push({ event: 'reopened', label: null, actor, at: h.createdAt });
    }
  }
  return out;
}

// The events of an issue whose whole history is nodes, with the labels no entry names as set at its creation: by its creator, or by an
// unknown account where a change is unrecorded, which may have set them.
function issueEvents(issue: LinearLabelled, nodes: LinearHistory[]): IssueEvent[] {
  const events = historyEvents(nodes);
  return [...createdWith((issue.labels?.nodes ?? []).map((l) => l.name), events, issue.createdAt, unrecorded(issue, nodes) ? null : userLogin(issue.creator)), ...events];
}

// Linear refuses a query above 10,000 points: 0.1 a property, 1 an object, a connection's children times its first (50 without one)
// (https://linear.app/developers/rate-limiting#understanding-query-complexity). These sizes keep each query below 5,000.
const LIST_PAGE = 75;
// shortcut: 453 points an issue, so an hour's 3,000,000 points read about 6,600 issues, smaller nested pages with a second read of the issues they cut when a backlog passes that.
const INVENTORY_PAGE = 10;
const ORIGINS_GROUP = 50;
const LABELLED_GROUP = 15;

// What tells when an issue last changed (unrecorded).
const LAST_CHANGES = 'createdAt updatedAt comments(first: 1, orderBy: updatedAt) { nodes { updatedAt } } attachments(first: 1, orderBy: updatedAt) { nodes { updatedAt } }';
const LIST_QUERY = 'query($filter: IssueFilter, $first: Int!, $after: String) { issues(filter: $filter, first: $first, after: $after, orderBy: createdAt) { nodes { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } assignee { email } labels(first: 50) { nodes { id name } } } pageInfo { hasNextPage endCursor } } }';
const INVENTORY_QUERY = 'query($filter: IssueFilter, $first: Int!, $after: String, $includeArchived: Boolean) { issues(filter: $filter, first: $first, after: $after, includeArchived: $includeArchived, orderBy: createdAt) { nodes { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } creator { displayName name email } assignee { displayName name email } projectMilestone { id name } labels(first: 100) { nodes { id name } } comments(first: 100) { nodes { body createdAt url user { displayName name email } } pageInfo { hasNextPage } } attachments(first: 50) { nodes { sourceType url metadata } } } pageInfo { hasNextPage endCursor } } }';
const UPDATED_QUERY = 'query($filter: IssueFilter, $first: Int!, $after: String) { issues(filter: $filter, first: $first, after: $after, orderBy: updatedAt) { nodes { number url createdAt title creator { displayName name email } labels(first: 50) { nodes { name } } } pageInfo { hasNextPage endCursor } } }';
const MATCHED_QUERY = 'query($filter: IssueFilter) { issues(filter: $filter, first: 100, orderBy: createdAt) { nodes { number title url updatedAt } } }';
const ORIGINS_QUERY = 'query($filter: IssueFilter, $first: Int!) { issues(filter: $filter, first: $first, includeArchived: true) { nodes { number title description creator { displayName name email admin } botActor { name userDisplayName } labels(first: 50) { nodes { name } } } } }';
const LABELLED_QUERY = 'query($filter: IssueFilter, $first: Int!) { issues(filter: $filter, first: $first, includeArchived: true) { nodes { number ' + LAST_CHANGES + ' creator { email } labels(first: 50) { nodes { name updatedAt } } history(first: 50) { pageInfo { hasNextPage } nodes { createdAt updatedAt actor { email } addedLabels { name updatedAt } removedLabels { name } } } } } }';
const VIEW_QUERY = 'query($id: String!) { issue(id: $id) { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } projectMilestone { id name } labels(first: 50) { nodes { id name } } } }';
const READ_QUERY = 'query($id: String!) { issue(id: $id) { id number title description url ' + LAST_CHANGES + ' state { id name type } creator { displayName name email admin } team { id key } labels(first: 50) { nodes { id name } } history(first: 100) { pageInfo { hasNextPage } nodes { updatedAt fromTitle toTitle updatedDescription actorId actor { email admin } actors { email admin } descriptionUpdatedBy { email admin } } } } }';
const CLOSING_QUERY = 'query($id: String!) { issue(id: $id) { state { id name type } labels(first: 100) { nodes { id name } } attachments(first: 50) { nodes { sourceType url metadata } } } }';
const ISSUE_QUERY = 'query($id: String!) { issue(id: $id) { state { id name type } title description createdAt updatedAt labels(first: 100) { nodes { id name } } attachments(first: 50) { nodes { sourceType url metadata } } } }';
const ID_QUERY = 'query($id: String!) { issue(id: $id) { id } }';
const LAST_COMMENT_QUERY = 'query($id: String!) { issue(id: $id) { comments(first: 1) { nodes { body } } } }';
const COMMENTS_QUERY = 'query($id: String!, $after: String) { issue(id: $id) { comments(first: 100, after: $after) { nodes { body createdAt editedAt url user { displayName name email admin } } pageInfo { hasNextPage endCursor } } } }';
const HISTORY_QUERY = 'query($id: String!, $after: String) { issue(id: $id) { ' + LAST_CHANGES + ' creator { email } labels(first: 50) { nodes { name } } history(first: 100, after: $after) { nodes { createdAt updatedAt actor { displayName name email } fromState { type } toState { type name } toAssignee { displayName name email } addedLabels { name } removedLabels { name } } pageInfo { hasNextPage endCursor } } } }';
const BLOCKERS_QUERY = 'query($id: String!) { issue(id: $id) { id inverseRelations(first: 100) { nodes { id type issue { id number state { type name } team { key } } } } } }';
const BLOCKING_QUERY = 'query($id: String!) { issue(id: $id) { id relations(first: 100) { nodes { id type relatedIssue { id number state { type } team { key } } } } } }';
const TEAM_QUERY = 'query($key: String!) { teams(filter: { key: { eq: $key } }, first: 1) { nodes { id key states { nodes { id name type } } labels(first: 100) { nodes { id name } pageInfo { hasNextPage endCursor } } } } issueLabels(filter: { team: { null: true } }, first: 100) { nodes { id name } pageInfo { hasNextPage endCursor } } }';
const TEAM_LABELS_QUERY = 'query($teamId: String!, $after: String) { team(id: $teamId) { labels(first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } } }';
const WORKSPACE_LABELS_QUERY = 'query($after: String) { issueLabels(filter: { team: { null: true } }, first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } }';
const MILESTONES_QUERY = 'query($key: String!) { projectMilestones(filter: { project: { accessibleTeams: { some: { key: { eq: $key } } } } }, first: 100) { nodes { id name } } }';
const ISSUE_LABELS_QUERY = 'query($id: String!) { issue(id: $id) { id labels(first: 100) { nodes { id name } } } }';

const CREATE_ISSUE = 'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id url } } }';
const UPDATE_ISSUE = 'mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id } } }';
const ADD_LABEL = 'mutation($id: String!, $labelId: String!) { issueAddLabel(id: $id, labelId: $labelId) { success } }';
const REMOVE_LABEL = 'mutation($id: String!, $labelId: String!) { issueRemoveLabel(id: $id, labelId: $labelId) { success } }';
const CREATE_LABEL = 'mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success issueLabel { id name } } }';
const CREATE_COMMENT = 'mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url } } }';
const CREATE_RELATION = 'mutation($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success issueRelation { id } } }';
const DELETE_RELATION = 'mutation($id: String!) { issueRelationDelete(id: $id) { success } }';

export const linearIssues = (run: Run = httpRunner()): IssueProvider => {
  const http = httpClient(run, access);
  const gql = <T,>(query: string, variables?: Record<string, unknown>, opts: { allowMissing?: boolean } = {}): T | null => {
    const { data: res } = http.send<GraphqlResponse<T>>('POST', '', { body: variables ? { query, variables } : { query } });
    if (res.errors?.length) {
      if (opts.allowMissing && isMissing(res.errors)) return null;
      throw new Error(`Linear GraphQL: ${res.errors.map((e) => e.message ?? 'unknown error').join('; ')}`);
    }
    if (!res.data) throw new Error('Linear GraphQL: empty data');
    return res.data;
  };

  // A team's issues by number, size to a query. Not one issue(id:) each: that field is never null, so a missing issue would void the whole answer.
  const byNumber = <T,>(query: string, repo: string, numbers: number[], size: number): T[] =>
    Array.from({ length: Math.ceil(numbers.length / size) }, (_, i) => numbers.slice(i * size, (i + 1) * size)).flatMap((group) =>
      gql<{ issues: { nodes: T[] } }>(query, { filter: { team: { key: { eqIgnoreCase: repo } }, number: { in: group } }, first: group.length })?.issues.nodes ?? []);

  const teamInfo = (repo: string) => {
    type LabelPage = { nodes: LinearLabel[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } };
    const data = gql<{
      teams: { nodes: { id: string; key: string; states: { nodes: LinearState[] }; labels: LabelPage }[] };
      issueLabels?: LabelPage;
    }>(TEAM_QUERY, { key: repo });
    const team = data?.teams.nodes[0];
    if (!team) throw httpError(404, `Linear team ${repo} not found`);
    const labels: LinearLabel[] = [...team.labels.nodes];
    let teamAfter = team.labels.pageInfo?.hasNextPage ? team.labels.pageInfo.endCursor ?? undefined : undefined;
    while (teamAfter) {
      const more = gql<{ team: { labels: LabelPage } | null }>(TEAM_LABELS_QUERY, { teamId: team.id, after: teamAfter });
      const page = more?.team?.labels;
      if (!page?.nodes.length) break;
      labels.push(...page.nodes);
      teamAfter = page.pageInfo?.hasNextPage && page.pageInfo.endCursor && page.pageInfo.endCursor !== teamAfter ? page.pageInfo.endCursor : undefined;
    }
    labels.push(...(data?.issueLabels?.nodes ?? []));
    let wsAfter = data?.issueLabels?.pageInfo?.hasNextPage ? data.issueLabels.pageInfo.endCursor ?? undefined : undefined;
    while (wsAfter) {
      const more = gql<{ issueLabels?: LabelPage }>(WORKSPACE_LABELS_QUERY, { after: wsAfter });
      const page = more?.issueLabels;
      if (!page?.nodes.length) break;
      labels.push(...page.nodes);
      wsAfter = page.pageInfo?.hasNextPage && page.pageInfo.endCursor && page.pageInfo.endCursor !== wsAfter ? page.pageInfo.endCursor : undefined;
    }
    return { id: team.id, states: team.states.nodes, labels };
  };

  const ensureLabels = (team: ReturnType<typeof teamInfo>, names: string[], createMissing: boolean): string[] => {
    const byLower = new Map(team.labels.map((l) => [l.name.toLowerCase(), l.id]));
    const ids: string[] = [];
    for (const name of names) {
      const existing = byLower.get(name.toLowerCase());
      if (existing) {
        ids.push(existing);
        continue;
      }
      if (!createMissing) continue;
      const created = gql<{ issueLabelCreate: { success: boolean; issueLabel: { id: string } | null } }>(CREATE_LABEL, { input: { teamId: team.id, name } });
      const createdId = created?.issueLabelCreate.issueLabel?.id;
      if (!createdId) throw new Error(`Linear: failed to create label ${name}`);
      byLower.set(name.toLowerCase(), createdId);
      ids.push(createdId);
    }
    return ids;
  };

  const readHistory = (repo: string, n: number): IssueEvent[] => {
    const all: LinearHistory[] = [];
    // The labels as the first page gives them: one added while the pages are read has no event in them.
    let issue: LinearLabelled | undefined;
    let after: string | undefined;
    for (;;) {
      const data = gql<{ issue: LinearLabelled & { history: { nodes: LinearHistory[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } } | null }>(
        HISTORY_QUERY,
        after ? { id: issueKey(repo, n), after } : { id: issueKey(repo, n) },
      );
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      issue ??= data.issue;
      all.push(...data.issue.history.nodes);
      const page = data.issue.history.pageInfo;
      if (page?.hasNextPage === false) return issueEvents(issue, all);
      if (!page?.endCursor) return historyEvents(all);
      after = page.endCursor;
    }
  };

  const issues: IssueProvider = {
    list: (repo, { state, label, search, limit }) => {
      const filter: Record<string, unknown> = { team: { key: { eq: repo } } };
      if (state === 'open') filter['state'] = { type: { nin: [...CLOSED_TYPES] } };
      else if (state === 'closed') filter['state'] = { type: { in: [...CLOSED_TYPES] } };
      if (label !== undefined) filter['labels'] = { some: { name: { eqIgnoreCase: label } } };
      if (search !== undefined) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          if (parsed.inTitle && !parsed.inBody) filter['title'] = { containsIgnoreCase: parsed.text };
          else if (parsed.inBody && !parsed.inTitle) filter['description'] = { containsIgnoreCase: parsed.text };
          else filter['or'] = [{ title: { containsIgnoreCase: parsed.text } }, { description: { containsIgnoreCase: parsed.text } }];
        }
        if (parsed.authorMe) filter['creator'] = { isMe: { eq: true } };
        else if (parsed.author) filter['creator'] = { or: [{ displayName: { eqIgnoreCase: parsed.author } }, { email: { eqIgnoreCase: parsed.author } }] };
      }
      const out: ListedIssue[] = [];
      let after: string | undefined;
      while (out.length < limit) {
        const pageSize = Math.min(LIST_PAGE, limit - out.length);
        const data = gql<{ issues: { nodes: LinearIssue[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } }>(
          LIST_QUERY,
          after ? { filter, first: pageSize, after } : { filter, first: pageSize },
        );
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          out.push({
            number: i.number,
            title: i.title,
            state: stateOf(i.state.type),
            body: i.description ?? '',
            url: i.url,
            labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
            assignees: [userLogin(i.assignee) ?? []].flat(),
            createdAt: i.createdAt,
            updatedAt: i.updatedAt,
            closedAt: i.completedAt ?? i.canceledAt ?? null,
          });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage || !page.endCursor || !nodes.length) break;
        after = page.endCursor;
      }
      return out.slice(0, limit);
    },

    inventory: (repo, state): IssueInventory => {
      const filter: Record<string, unknown> = { team: { key: { eq: repo } } };
      if (state === 'open') filter['state'] = { type: { nin: [...CLOSED_TYPES] } };
      else if (state === 'closed') filter['state'] = { type: { in: [...CLOSED_TYPES] } };
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let after: string | undefined;
      let complete = false;
      for (;;) {
        const at = `page after ${after ?? 'start'}`;
        let data: { issues: { nodes: LinearIssue[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } } | null;
        try {
          data = gql<{ issues: { nodes: LinearIssue[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } }>(
            INVENTORY_QUERY,
            after ? { filter, first: INVENTORY_PAGE, after, includeArchived: state !== 'open' } : { filter, first: INVENTORY_PAGE, includeArchived: state !== 'open' },
          );
        } catch (e) {
          failures.push({ at, error: firstErrorLine(e) });
          break;
        }
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          const commentNodes = i.comments?.nodes ?? [];
          if (i.comments?.pageInfo?.hasNextPage) {
            failures.push({ at: `issue ${i.number}`, error: `first ${commentNodes.length} comments fetched (more exist)` });
          }
          const closedBy = (i.attachments?.nodes ?? []).map(closingPr).filter((pr): pr is ClosingPullRequest => pr !== null);
          const assigneeLogin = userLogin(i.assignee);
          issues.push({
            number: i.number,
            title: i.title,
            body: i.description ?? '',
            state: stateOf(i.state.type),
            stateReason: reasonOf(i.state),
            url: i.url,
            createdAt: i.createdAt,
            updatedAt: i.updatedAt,
            closedAt: i.completedAt ?? i.canceledAt ?? null,
            author: { login: userLogin(i.creator) },
            labels: { nodes: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })) },
            milestone: i.projectMilestone ? { title: i.projectMilestone.name } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: {
              totalCount: commentNodes.length,
              nodes: commentNodes.map((c) => ({ author: { login: userLogin(c.user) }, body: c.body, createdAt: c.createdAt, url: c.url })),
            },
            closedByPullRequestsReferences: {
              nodes: closedBy.map((pr) => ({ number: pr.number, state: pr.state, mergedAt: null })),
            },
          });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage) { complete = true; break; }
        if (!page.endCursor || page.endCursor === after) { failures.push({ at, error: 'a next page without a new cursor' }); break; }
        after = page.endCursor;
      }
      return { viewerPermission: null, complete, issues, failures };
    },

    solved: (repo, numbers) => {
      const issues = new Map<number, SolvedIssue>();
      for (const n of numbers) {
        const data = gql<{ issue: LinearIssue | null }>(ISSUE_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
        if (data?.issue) {
          const closedBy = (data.issue.attachments?.nodes ?? []).map(solvedAttachment).filter((pr): pr is SolvedPullRequest => pr !== null);
          issues.set(n, { title: data.issue.title, body: data.issue.description ?? '', labels: (data.issue.labels?.nodes ?? []).map((l) => l.name), closedBy });
        }
      }
      return { repo, issues };
    },

    updatedSince: (repo, since, limit) => {
      const filter = { team: { key: { eq: repo } }, updatedAt: { gt: since } };
      const out: UpdatedIssue[] = [];
      let after: string | undefined;
      while (out.length < limit) {
        const pageSize = Math.min(LIST_PAGE, limit - out.length);
        const data = gql<{ issues: { nodes: { number: number; url: string; createdAt: string; title: string; creator?: LinearUser; labels?: { nodes: { name: string }[] } }[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } }>(
          UPDATED_QUERY,
          after ? { filter, first: pageSize, after } : { filter, first: pageSize },
        );
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          out.push({ number: i.number, url: i.url, title: i.title, user: { login: userLogin(i.creator) }, labels: (i.labels?.nodes ?? []).map((l) => l.name), createdAt: i.createdAt, pullRequest: false });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage || !page.endCursor || !nodes.length) break;
        after = page.endCursor;
      }
      return out.slice(0, limit);
    },

    view: (repo, n) => {
      const data = gql<{ issue: LinearIssue | null }>(VIEW_QUERY, { id: issueKey(repo, n) });
      const i = data?.issue;
      if (!i) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return {
        state: stateOf(i.state.type),
        stateReason: reasonOf(i.state),
        title: i.title,
        body: i.description ?? '',
        labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
        milestone: i.projectMilestone?.name ?? null,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
      };
    },

    read: (repo, n) => {
      const data = gql<{ issue: (LinearIssue & LinearChanges) | null }>(READ_QUERY, { id: issueKey(repo, n) });
      const i = data?.issue;
      if (!i) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return {
        author: userLogin(i.creator),
        association: associationOf(i.creator),
        editors: textEditors(i),
        body: i.description ?? '',
        at: i.createdAt,
        url: i.url,
        number: i.number,
        title: i.title,
        state: stateOf(i.state.type),
        labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
        repo: i.team?.key ?? repo,
        pullRequest: false,
      };
    },

    closing: (repo, n) => {
      const data = gql<{ issue: LinearIssue | null }>(CLOSING_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
      const i = data?.issue;
      if (!i) return null;
      return {
        state: stateOf(i.state.type),
        labels: (i.labels?.nodes ?? []).map((l) => l.name),
        closedBy: (i.attachments?.nodes ?? []).map(closingPr).filter((pr): pr is ClosingPullRequest => pr !== null),
      };
    },

    issue: (repo, n) => {
      const data = gql<{ issue: LinearIssue | null }>(ISSUE_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
      const i = data?.issue;
      if (!i) return null;
      const prs = (i.attachments?.nodes ?? []).map(closingPr).filter((pr): pr is ClosingPullRequest => pr !== null && pr.state !== 'CLOSED');
      return {
        state: stateOf(i.state.type),
        title: i.title,
        body: i.description ?? '',
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        labels: (i.labels?.nodes ?? []).map((l) => l.name),
        closedBy: prs.slice(0, 50).map(({ state, isCrossRepository }) => ({ state, isCrossRepository })),
      };
    },

    origins: (repo, numbers) => {
      // An integration that wrote an issue for a person names them (userDisplayName): no bot's issue, and no login, as anyone picks that name.
      const botOf = (i: LinearIssue) => (!i.creator && i.botActor && !i.botActor.userDisplayName ? i.botActor : null);
      return new Map(byNumber<LinearIssue>(ORIGINS_QUERY, repo, numbers, ORIGINS_GROUP).map((i) => [i.number, { title: i.title, author: userLogin(i.creator) ?? botOf(i)?.name ?? null, association: associationOf(i.creator), bot: botOf(i) !== null, labels: (i.labels?.nodes ?? []).map((l) => l.name), body: i.description ?? '' }]));
    },

    labelled: (items) => {
      type Labelled = LinearLabelled & { number: number; history?: { nodes: LinearHistory[]; pageInfo?: { hasNextPage: boolean } } };
      const keyOf = (repo: string, n: number) => issueKey(repo.toLowerCase(), n);
      const found = new Map([...Map.groupBy(items, (i) => i.repo.toLowerCase())].flatMap(([repo, group]) =>
        byNumber<Labelled>(LABELLED_QUERY, repo, group.map((i) => i.number), LABELLED_GROUP).map((i) => [keyOf(repo, i.number), i] as const)));
      return items.map(({ repo, number }): LabelHistory | null => {
        const item = found.get(keyOf(repo, number));
        if (!item) return null;
        const nodes = item.history?.nodes ?? [], labels = item.labels?.nodes ?? [];
        const changed = new Map([...nodes.flatMap((h) => h.addedLabels ?? []), ...labels].map((l) => [l.name, l.updatedAt]));
        const added = (item.history?.pageInfo?.hasNextPage === false ? issueEvents(item, nodes) : historyEvents(nodes)).flatMap(({ event, label, at, actor }) =>
          (event === 'labeled' && label !== null ? [{ label, labelUpdatedAt: changed.get(label) ?? '9999-12-31T23:59:59.000Z', at, actor }] : []));
        return { labels: labels.map((l) => l.name), added: added.slice(-50) };
      });
    },

    id: (repo, n) => {
      const data = gql<{ issue: { id: string } | null }>(ID_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue?.id) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.id;
    },

    lastComment: (repo, n) => {
      const data = gql<{ issue: { comments: { nodes: { body: string }[] } } | null }>(LAST_COMMENT_QUERY, { id: issueKey(repo, n) });
      return data?.issue?.comments.nodes[0]?.body ?? '';
    },

    create: (repo, title, labels, body) => {
      const team = teamInfo(repo);
      const labelIds = ensureLabels(team, labels, true);
      const res = gql<{ issueCreate: { success: boolean; issue: { url: string } } }>(CREATE_ISSUE, {
        input: { teamId: team.id, title, description: body, ...(labelIds.length ? { labelIds } : {}) },
      });
      if (!res?.issueCreate.success || !res.issueCreate.issue.url) throw new Error('Linear: issueCreate failed');
      return res.issueCreate.issue.url;
    },

    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const input: Record<string, unknown> = {};
      if (title !== undefined) input['title'] = title;
      if (body !== undefined) input['description'] = body;
      if (addLabels.length) input['addedLabelIds'] = ensureLabels(teamInfo(repo), addLabels, true);
      if (removeLabels.length) input['removedLabelIds'] = ensureLabels(teamInfo(repo), removeLabels, false);
      if (milestone === null) input['projectMilestoneId'] = null;
      else if (milestone !== undefined) {
        const data = gql<{ projectMilestones: { nodes: { id: string; name: string }[] } }>(MILESTONES_QUERY, { key: repo });
        const found = data?.projectMilestones.nodes.find((m) => m.name === milestone);
        if (!found) throw httpError(404, `Linear milestone ${milestone} not found`);
        input['projectMilestoneId'] = found.id;
      }
      if (Object.keys(input).length) gql(UPDATE_ISSUE, { id: issueKey(repo, n), input });
    },

    close: (repo, n, { reason, duplicateOf, comment }) => {
      const key = issueKey(repo, n);
      if (comment !== undefined) gql(CREATE_COMMENT, { input: { issueId: key, body: comment } });
      // The relation closes the issue: Linear moves it to the team's duplicate state.
      if (duplicateOf !== undefined) {
        gql(CREATE_RELATION, { input: { issueId: key, relatedIssueId: issueKey(repo, duplicateOf), type: 'duplicate' } });
        return;
      }
      const type = /^not[_ ]planned$/i.test(reason ?? '') ? 'canceled' : 'completed';
      const target = teamInfo(repo).states.find((s) => s.type === type);
      if (!target) throw new Error(`Linear: team ${repo} has no ${type} workflow state`);
      gql(UPDATE_ISSUE, { id: key, input: { stateId: target.id } });
    },

    reopen: (repo, n) => {
      const { states } = teamInfo(repo);
      const order = ['unstarted', 'backlog', 'triage', 'started'];
      const target = order.map((t) => states.find((s) => s.type === t)).find(Boolean);
      if (!target) throw new Error(`Linear: team ${repo} has no open workflow state`);
      gql(UPDATE_ISSUE, { id: issueKey(repo, n), input: { stateId: target.id } });
    },

    canCloseAsDuplicate: () => true,

    addLabel: (repo, n, name) => {
      const [labelId] = ensureLabels(teamInfo(repo), [name], true);
      if (!labelId) throw new Error(`Linear: could not resolve label ${name}`);
      gql(ADD_LABEL, { id: issueKey(repo, n), labelId });
    },

    removeLabel: (repo, n, name) => {
      const data = gql<{ issue: { id: string; labels: { nodes: LinearLabel[] } } | null }>(ISSUE_LABELS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      const found = data.issue.labels.nodes.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!found) throw httpError(404, `Label ${name} is not on ${issueKey(repo, n)}`);
      gql(REMOVE_LABEL, { id: data.issue.id, labelId: found.id });
    },

    createLabel: (repo, { name, description, color }) => {
      const team = teamInfo(repo);
      if (team.labels.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw httpError(422, `Linear label ${name} already exists`);
      const hex = color === undefined ? undefined : color.startsWith('#') ? color : `#${color}`;
      gql(CREATE_LABEL, { input: { teamId: team.id, name, description, ...(hex === undefined ? {} : { color: hex }) } });
    },

    // Linear's file storage takes the API's login (https://linear.app/developers/file-storage-authentication).
    picture: (_repo, link) => (/^https:\/\/uploads\.linear\.app\/[\w/-]+$/.test(link) ? { url: link, headers: access().headers } : null),

    comments: (repo, n, _cached) => {
      const all: LinearComment[] = [];
      let after: string | undefined;
      for (;;) {
        const data = gql<{ issue: { comments: { nodes: LinearComment[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } } } | null }>(
          COMMENTS_QUERY,
          after ? { id: issueKey(repo, n), after } : { id: issueKey(repo, n) },
        );
        if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
        all.push(...data.issue.comments.nodes);
        const page = data.issue.comments.pageInfo;
        if (!page?.hasNextPage || !page.endCursor) break;
        after = page.endCursor;
      }
      return all
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((c): Post => ({ author: userLogin(c.user), association: associationOf(c.user), editors: c.editedAt === null ? [] : [UNKNOWN_EDITOR], body: c.body, at: c.createdAt, url: c.url }));
    },

    comment: (repo, n, body) => {
      const res = gql<{ commentCreate: { success: boolean; comment: { url: string } } }>(CREATE_COMMENT, { input: { issueId: issueKey(repo, n), body } });
      if (!res?.commentCreate.success || !res.commentCreate.comment.url) throw new Error('Linear: commentCreate failed');
      return res.commentCreate.comment.url;
    },

    login: () => named(gql<{ viewer: { email?: string | null } }>('query { viewer { email } }')?.viewer.email, 'Linear'),
    // An admin is ADMIN, a guest READ, a member of the team WRITE; a workspace member outside the team is READ.
    viewerPermission: (repo) => {
      const v = gql<{ viewer: { admin?: boolean; guest?: boolean; teams: { nodes: { key: string }[] } } }>('query { viewer { admin guest teams(first: 250) { nodes { key } } } }')?.viewer;
      return v?.admin ? 'ADMIN' : v && !v.guest && v.teams.nodes.some((t) => t.key.toLowerCase() === repo.toLowerCase()) ? 'WRITE' : v ? 'READ' : '';
    },
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's IssueFilter as JSON, within the team's open issues.
    triggerEvents: (...ask) => trackerEvents(() => issues, 'Linear', (repo, query) => {
      let wanted: unknown;
      try { wanted = JSON.parse(query); } catch { throw new Error(`issue.matched: the Linear query is no IssueFilter as JSON: ${query}`); }
      if (wanted === null || typeof wanted !== 'object' || Array.isArray(wanted)) throw new Error(`issue.matched: the Linear query is no IssueFilter object: ${query}`);
      const filter = { and: [wanted, { team: { key: { eq: repo } } }, { state: { type: { nin: [...CLOSED_TYPES] } } }] };
      return (gql<{ issues: { nodes: LinearIssue[] } }>(MATCHED_QUERY, { filter })?.issues.nodes ?? [])
        .map((i) => issueMatch(`issue:${i.number}`, i.updatedAt, i.number, i.title, i.url));
    })(...ask),

    events: (repo, n, _cached) => readHistory(repo, n),
    timeline: (repo, n) => readHistory(repo, n),

    labelNames: (repo) => teamInfo(repo).labels.map((l) => l.name),
    // An issue's own relations of type blocks name the issues it blocks; its inverse relations, those that block it.
    blocking: (repo, n) => {
      const data = gql<{ issue: { relations: { nodes: { type: string; relatedIssue: { number: number; state: { type: string }; team: { key: string } } }[] } } | null }>(BLOCKING_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.relations.nodes
        .filter((r) => r.type === 'blocks')
        .map((r): Blocker => ({ repo: r.relatedIssue.team.key, number: r.relatedIssue.number, state: stateOf(r.relatedIssue.state.type) }));
    },
    blockers: (repo, n, _cached) => {
      const data = gql<{ issue: { id: string; inverseRelations: { nodes: LinearRelation[] } } | null }>(BLOCKERS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.inverseRelations.nodes
        .filter((r) => r.type === 'blocks')
        .map((r) => ({ repo: r.issue.team.key, number: r.issue.number, state: stateOf(r.issue.state.type), stateReason: reasonOf(r.issue.state) }));
    },

    addBlocker: (repo, n, id) => {
      gql(CREATE_RELATION, { input: { issueId: id, relatedIssueId: issueKey(repo, n), type: 'blocks' } });
    },

    removeBlocker: (repo, n, id) => {
      const data = gql<{ issue: { id: string; inverseRelations: { nodes: LinearRelation[] } } | null }>(BLOCKERS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      const found = data.issue.inverseRelations.nodes.find((r) => r.type === 'blocks' && r.issue.id === id);
      if (!found) throw httpError(404, `Blocker ${id} is not on ${issueKey(repo, n)}`);
      gql(DELETE_RELATION, { id: found.id });
    },
  };
  return issues;
};
