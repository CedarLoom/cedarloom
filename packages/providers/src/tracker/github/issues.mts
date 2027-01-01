// The GitHub issue provider (packages/contracts/src/tracker.mts), through gh. It owns no runner and no budget: it runs on a runner of
// packages/providers/src/tracker/github/repository.mts. In the watcher that is the one budget, which counts and gates issue and repository calls alike.
import { escaped } from '@cedarloom/shared/child';
import { byAgent } from '@cedarloom/shared/thread';
import { RATE_LIMIT } from '@cedarloom/config/policy';
import { githubHost } from '@cedarloom/contracts/origins';
import { type Actor, actorLogin, attributed, CHANGED, type Edits, EDITS, editorsIn, editorsOf, ITEM_EDITS, type ItemEdits, itemEditors, NODE } from './editors.mts';
import { conditional, parsed } from './repository.mts';
import type { Run } from '@cedarloom/contracts/tracker';
import { githubIssueEvents } from './issue-events.mts';
import type { ClosingPullRequest, Issue, IssueInventory, IssueProvider, Item, ListedIssue, Post, QuestionRead, SolvedIssue, SolvedPullRequest } from '@cedarloom/contracts/tracker';
import { UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';

// The path of an issue's or pull request's list of comments, events or blockers.
const LIST = (repo: string, n: number, list: string) => `repos/${repo}/issues/${n}/${list}`;

const CLOSING = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { number state headRefName headRefOid isCrossRepository } } } } }';
type Closing = { state: string; labels: { nodes: { name: string }[] }; closedByPullRequestsReferences: { nodes: ClosingPullRequest[] } };
const ISSUE = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state title createdAt updatedAt body labels(first: 100) { nodes { name } } assignees(first: 10) { nodes { login } } closedByPullRequestsReferences(first: 50) { nodes { state isCrossRepository } } } } }';
type IssueNode = { state: string; title: string; createdAt: string; updatedAt: string; body: string; labels: { nodes: { name: string }[] }; assignees?: { nodes: { login: string }[] }; closedByPullRequestsReferences: { nodes: { state: string; isCrossRepository: boolean }[] } };
// A REST comment or issue as a Post without its editors, its event as an IssueEvent, and an issue as a Blocker.
const POST = '{author: .user.login, association: .author_association, body: (.body // ""), at: .created_at, url: .html_url}';
const EDITS_QUERY = `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issueOrPullRequest(number: $n) { ... on Issue { ${ITEM_EDITS} } ... on PullRequest { ${ITEM_EDITS} } } } }`;
const EVENT = '{event, label: (.label.name // null), actor: (.actor.login // null), at: .created_at}';
const BLOCKER = '{repo: (.repository_url | sub("^.*/repos/"; "")), number, state: (.state | ascii_upcase)}';
// The gh issue list and gh issue view fields of ListedIssue and Issue.
const LISTED = 'number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt';
const VIEWED = 'state,stateReason,title,body,labels,milestone,createdAt,updatedAt';
// gh prints a time not yet set as null or as the zero time.
const time = (at: string | null) => (at && !at.startsWith('0001-') ? at : null);
// gh's error for an issue that is deleted, moved or no issue.
const NO_ISSUE = /Could not resolve to an issue/i;
// An issue's or pull request's labels and its newest labeled events.
const LABELED = 'labels(first: 50) { nodes { name } } timelineItems(itemTypes: LABELED_EVENT, last: 50) { nodes { ... on LabeledEvent { createdAt label { name updatedAt } actor { __typename login } } } }';
type Labeled = { labels: { nodes: { name: string }[] } | null; timelineItems: { nodes: ({ createdAt: string; label: { name: string; updatedAt: string } | null; actor: Actor | null } | null)[] | null } | null } | null;
// Where an issue or pull request came from (origins); GitHub allows it 100 labels.
const ORIGIN = 'title body authorAssociation author { __typename login } labels(first: 100) { nodes { name } }';
type RawOrigin = { title: string; body: string; authorAssociation: string; author: Actor | null; labels: { nodes: { name: string }[] } | null };
type LabeledAnswer = { data?: Record<string, { issueOrPullRequest: Labeled } | null> | null };
// A backlog inventory page: 50 issues per GraphQL call, ordered oldest first, with their first 100 comments and 20 closing PRs; the editors
// of an issue's edited comments take one more call.
const INVENTORY_PAGE = 50;
const INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { __typename login } ${ITEM_EDITS}
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { id author { __typename login } body createdAt lastEditedAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
const INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`;
// Bench task issues: 50 to a GraphQL call, each with its closing pull requests' commits and first 100 changed files.
const SOLVED_FIELDS = 'title body labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { title merged mergedAt baseRefOid mergeCommit { oid } baseRepository { nameWithOwner } changedFiles files(first: 100) { nodes { path changeType } } } }';
type RawSolvedPr = { title: string; merged: boolean; mergedAt: string | null; baseRefOid: string; mergeCommit: { oid: string } | null; baseRepository: { nameWithOwner: string } | null; changedFiles: number; files: { nodes: { path: string; changeType: string }[] } | null };
type RawSolvedIssue = { title: string; body: string; labels: { nodes: { name: string }[] }; closedByPullRequestsReferences: { nodes: RawSolvedPr[] } };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};
const solvedPr = (p: RawSolvedPr): SolvedPullRequest => ({
  title: p.title, merged: p.merged, mergedAt: p.mergedAt, baseRefOid: p.baseRefOid,
  mergeCommit: p.mergeCommit?.oid ?? null, baseRepository: p.baseRepository?.nameWithOwner ?? null,
  changedFiles: p.changedFiles, files: (p.files?.nodes ?? []).map((f) => ({ path: f.path, deleted: f.changeType === 'DELETED' })),
});

// questionRead's GraphQL: an issue or pull request with its newest 100 comments and label events, the newest 20 edits of an issue's
// body, a pull request's newest 50 reviews; the comment and label event pages before a cursor.
type CommentNode = { id: string; fullDatabaseId?: string | null; url: string; createdAt: string; body: string; author: { login: string } | null; authorAssociation: string; userContentEdits?: Edits };
type TimelineNode = { kind: string; createdAt?: string; label?: { name: string } | null } | null;
type EditNode = { editedAt: string; editor: { login: string } | null; diff: string | null } | null;
type ReviewNode = { author: { login: string } | null; authorAssociation: string; body: string | null; submittedAt: string | null; state: string; comments?: { nodes: ({ author: { login: string } | null; authorAssociation: string; body: string | null; createdAt: string } | null)[] } } | null;
type PageInfo = { hasPreviousPage: boolean; startCursor: string | null };
type QuestionNode = {
  kind: 'Issue' | 'PullRequest';
  id: string;
  fullDatabaseId?: string | null;
  url: string;
  state: string;
  createdAt: string;
  body: string;
  author: { login: string } | null;
  labels: { nodes: { name: string }[] };
  includesCreatedEdit?: boolean;
  userContentEdits?: { pageInfo?: { hasPreviousPage: boolean }; nodes: EditNode[] };
  comments: { pageInfo: PageInfo; nodes: (CommentNode | null)[] };
  reviews?: { nodes: ReviewNode[] };
  timelineItems: { pageInfo: PageInfo; nodes: TimelineNode[] };
};
const COMMENT_FIELDS = `id fullDatabaseId url createdAt body author { __typename login } authorAssociation ${EDITS}`;
const TIMELINE_FIELDS = 'kind: __typename ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }';
const QUESTION_READ = `query($owner: String!, $name: String!, $n: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    nameWithOwner viewerPermission
    issueOrPullRequest(number: $n) {
      kind: __typename
      ... on Issue {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        includesCreatedEdit
        userContentEdits(last: 20) { pageInfo { hasPreviousPage } nodes { editedAt editor { login } diff } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
      ... on PullRequest {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        reviews(last: 50) { nodes { author { login } authorAssociation body submittedAt state comments(last: 50) { nodes { author { login } authorAssociation body createdAt } } } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
    }
  }
}`;
const QUESTION_COMMENTS_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
      ... on PullRequest { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
    }
  }
}`;
const QUESTION_TIMELINE_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
      ... on PullRequest { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
    }
  }
}`;
// A comment another account edited names no author, and its agent text is no question (question-read.mts).
const questionComment = (c: CommentNode) => {
  const kept = editorsIn(c.userContentEdits).every((e) => e.author !== null && e.author === actorLogin(c.author));
  return { id: c.id, databaseId: c.fullDatabaseId ?? null, url: c.url, author: kept ? c.author?.login ?? null : null, association: c.authorAssociation, body: kept || !byAgent(c.body) ? c.body : '', at: c.createdAt };
};

// An issue or pull request as cedarloom answer reads it (packages/contracts/src/tracker.mts questionRead), paging back through comments and label events.
function questionRead(gh: (...args: string[]) => string, repo: string, n: number, label: string): QuestionRead {
  const [owner = '', name = ''] = repo.split('/');
  const query = (text: string, ...more: string[]) => JSON.parse(gh('api', 'graphql', '-f', `query=${text}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`, ...more)) as unknown;
  const res = query(QUESTION_READ) as { data?: { viewer?: { login?: string | null }; repository?: { nameWithOwner: string; viewerPermission: string | null; issueOrPullRequest: QuestionNode | null } | null } };
  const repository = res.data?.repository;
  const item = repository?.issueOrPullRequest;
  if (!repository || !item || (item.kind !== 'Issue' && item.kind !== 'PullRequest')) throw new Error(`${repo}#${n}: pull request or issue not found`);
  const labels = item.labels.nodes.map((l) => l.name);
  const same = (name: string | undefined) => name?.toLowerCase() === label.toLowerCase();
  const canContinue = item.state === 'OPEN' && labels.some(same) && ['ADMIN', 'MAINTAIN', 'WRITE'].includes(repository.viewerPermission ?? '');

  const commentPages: CommentNode[][] = [item.comments.nodes.filter((c): c is CommentNode => c !== null)];
  let commentPage = item.comments.pageInfo;
  while (canContinue && commentPage.hasPreviousPage && typeof commentPage.startCursor === 'string') {
    const prev = commentPage.startCursor;
    const next = query(QUESTION_COMMENTS_PAGE, '-f', `before=${prev}`) as { data?: { repository?: { issueOrPullRequest?: { comments?: { pageInfo: PageInfo; nodes: (CommentNode | null)[] } } | null } | null } };
    const page = next.data?.repository?.issueOrPullRequest?.comments;
    if (!page) break;
    commentPages.push(page.nodes.filter((c): c is CommentNode => c !== null));
    if (page.pageInfo.startCursor === prev) break;
    commentPage = page.pageInfo;
  }

  let labelled: string | null = null;
  let unlabelled: string | null = null;
  const scanTimeline = (nodes: TimelineNode[]) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || !node.createdAt || !same(node.label?.name)) continue;
      if (node.kind === 'LabeledEvent' && labelled === null) labelled = node.createdAt;
      else if (node.kind === 'UnlabeledEvent' && unlabelled === null) unlabelled = node.createdAt;
    }
  };
  scanTimeline(item.timelineItems.nodes);
  let timelinePage = item.timelineItems.pageInfo;
  while (canContinue && (labelled === null || unlabelled === null) && timelinePage.hasPreviousPage && typeof timelinePage.startCursor === 'string') {
    const prev = timelinePage.startCursor;
    const next = query(QUESTION_TIMELINE_PAGE, '-f', `before=${prev}`) as { data?: { repository?: { issueOrPullRequest?: { timelineItems?: { pageInfo: PageInfo; nodes: TimelineNode[] } } | null } | null } };
    const page = next.data?.repository?.issueOrPullRequest?.timelineItems;
    if (!page) break;
    scanTimeline(page.nodes);
    if (page.pageInfo.startCursor === prev) break;
    timelinePage = page.pageInfo;
  }

  const reviews: QuestionRead['reviews'] = [];
  for (const rev of item.reviews?.nodes ?? []) {
    if (!rev || rev.state === 'PENDING') continue;
    if (rev.submittedAt !== null) reviews.push({ author: rev.author?.login ?? null, association: rev.authorAssociation, body: rev.body ?? '', at: rev.submittedAt, state: rev.state });
    for (const rc of rev.comments?.nodes ?? []) {
      if (!rc) continue;
      // An inline comment drafted in a pending review keeps its draft createdAt after the review submits; use the later time.
      const at = rev.submittedAt !== null && Date.parse(rev.submittedAt) > Date.parse(rc.createdAt) ? rev.submittedAt : rc.createdAt;
      reviews.push({ author: rc.author?.login ?? null, association: rc.authorAssociation, body: rc.body ?? '', at });
    }
  }

  const edits = item.kind === 'Issue'
    ? (item.userContentEdits?.nodes ?? []).filter((e): e is NonNullable<EditNode> => e !== null).map((e) => ({ editedAt: e.editedAt, editor: e.editor?.login ?? null, diff: e.diff ?? null }))
    : undefined;
  const editsTruncated = item.kind === 'Issue' && edits !== undefined && edits.length > 0
    && (item.userContentEdits?.pageInfo?.hasPreviousPage === true || item.includesCreatedEdit === false);

  return {
    repo: repository.nameWithOwner,
    viewer: res.data?.viewer?.login ?? '',
    viewerPermission: repository.viewerPermission,
    kind: item.kind,
    state: item.state,
    labels,
    needsHuman: { label, labelled, unlabelled },
    issue: {
      id: item.id,
      databaseId: item.fullDatabaseId ?? null,
      url: item.url,
      author: item.author?.login ?? null,
      body: item.body,
      at: item.createdAt,
      ...(edits && edits.length > 0 ? { edits } : {}),
      ...(editsTruncated ? { editsTruncated: true } : {}),
    },
    comments: commentPages.toReversed().flat().map(questionComment),
    reviews,
  };
}

// The provider over run, a runner or the budget.
export const githubIssues = (run: Run): IssueProvider => {
  const gh = (...args: string[]) => run(args);
  const issueOf = <T,>(repo: string, n: number, query: string): T | null => {
    const [owner = '', name = ''] = repo.split('/');
    try {
      return (JSON.parse(gh('api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`)) as { data: { repository: { issue: T | null } | null } }).data.repository?.issue ?? null;
    } catch (e) {
      if (NO_ISSUE.test(String((e as { stderr?: string }).stderr ?? ''))) return null;
      throw e;
    }
  };
  const read = <T,>(repo: string, n: number, list: string, jq: string, cached: boolean) => (cached ? conditional<T>(run, LIST(repo, n, list), jq) : parsed<T>(gh('api', LIST(repo, n, list), '--paginate', '--jq', jq)));
  // The fields of repo that a query of aliases names; gh exits 1 when an alias fails and still prints the rest, which then lacks that one.
  const aliased = (repo: string, fields: string): Record<string, unknown> => {
    const [owner = '', name = ''] = repo.split('/');
    let out = '', failed = 'exit status 0';
    try { out = gh('api', 'graphql', '-f', `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, '-f', `owner=${owner}`, '-f', `name=${name}`); } catch (e) {
      const error = e as Error & { stdout?: string; stderr?: string; status?: number | null };
      out = error.stdout ?? '';
      failed = error.stderr?.trim().split('\n')[0] || (typeof error.status === 'number' ? `exit status ${error.status}` : error.message.split('\n')[0] ?? '');
    }
    let doc: Record<string, unknown> = {};
    try { const parsed = JSON.parse(out); if (isObject(parsed)) doc = parsed; } catch { /* no JSON: the error below */ }
    const repository = isObject(doc['data']) ? doc['data']['repository'] : null;
    if (!isObject(repository)) {
      const msg = Array.isArray(doc['errors']) && isObject(doc['errors'][0]) ? String(doc['errors'][0]['message']) : '';
      throw new Error(`gh api graphql: ${repo}: ${escaped(msg || failed)}`);
    }
    return repository;
  };
  const list: IssueProvider['list'] = (repo, { state, label, search, limit }) => (JSON.parse(gh('issue', 'list', '-R', repo, ...(label === undefined ? [] : ['--label', label]), '--state', state, ...(search === undefined ? [] : ['--search', search]), '--limit', String(limit), '--json', LISTED)) as (Omit<ListedIssue, 'assignees' | 'author'> & { assignees?: { login: string }[]; author?: { login: string } | null })[])
    .map(({ assignees, author, ...i }) => ({ ...i, ...(assignees ? { assignees: assignees.map((a) => a.login) } : {}), ...(author === undefined ? {} : { author: author?.login || null }), closedAt: time(i.closedAt) }));
  return {
    list,
    inventory: (repo, state): IssueInventory => {
      const [owner = '', name = ''] = repo.split('/');
      const issues: Record<string, unknown>[] = [];
      const failures: { at: string; error: string }[] = [];
      let after: string | null = null;
      let complete = false;
      let viewerPermission: string | null = null;
      for (;;) {
        const args = ['api', 'graphql', '-f', `query=${INVENTORY_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `first=${INVENTORY_PAGE}`,
          ...(after ? ['-f', `after=${after}`] : []), ...(state !== 'all' ? ['-f', `states[]=${state.toUpperCase()}`] : [])];
        const at = `page after ${after ?? 'start'}`;
        let text: string;
        try {
          text = run(args);
        } catch (e) {
          // gh exits 1 on a GraphQL error and still prints the response, which may hold the page.
          const out = String((e as { stdout?: unknown }).stdout ?? '');
          const err = firstLine(e);
          if (RATE_LIMIT.test(err) || !out.includes('"data"')) { failures.push({ at, error: err }); break; }
          text = out;
        }
        let page: unknown;
        try { page = JSON.parse(text); } catch { failures.push({ at, error: 'gh printed no JSON' }); break; }
        const doc = isObject(page) ? page : {};
        for (const err of Array.isArray(doc['errors']) ? doc['errors'] : []) failures.push({ at, error: isObject(err) ? String(err['message']) : String(err) });
        const repository = isObject(doc['data']) && isObject(doc['data']['repository']) ? doc['data']['repository'] : null;
        if (typeof repository?.['viewerPermission'] === 'string') viewerPermission = repository['viewerPermission'];
        const data = repository ? repository['issues'] : null;
        if (!isObject(data) || !Array.isArray(data['nodes']) || !isObject(data['pageInfo'])) { failures.push({ at, error: 'no issues in the response' }); break; }
        const commentsOf = (node: Record<string, unknown>) => (isObject(node['comments']) && Array.isArray(node['comments']['nodes']) ? node['comments']['nodes'].filter(isObject) : []);
        const nodes = data['nodes'].filter(isObject);
        let edits: ReturnType<typeof editorsOf>;
        try { edits = editorsOf(gh, nodes.flatMap(commentsOf).filter((c) => c['lastEditedAt'] !== null).map((c) => String(c['id']))); } catch (e) { failures.push({ at, error: firstLine(e) }); break; }
        for (const node of nodes) {
          const { userContentEdits, timelineItems, ...issue } = node, comments = node['comments'];
          const login = (by: unknown) => ({ login: actorLogin(by as Actor | null) });
          issues.push({
            ...issue, author: login(node['author']), editors: itemEditors({ userContentEdits, timelineItems } as ItemEdits),
            comments: { ...(isObject(comments) ? comments : {}), nodes: commentsOf(node).map(({ id, lastEditedAt, ...c }) => ({ ...c, author: login(c['author']), editors: lastEditedAt === null ? [] : edits.get(String(id)) ?? [UNKNOWN_EDITOR] })) },
          });
          // shortcut: the first 100 comments of an issue, the rest reported missing; page through them once an issue that long needs judging.
          if (isObject(comments) && Array.isArray(comments['nodes']) && Number(comments['totalCount']) > comments['nodes'].length) failures.push({ at: `issue ${String(node['number'])}`, error: `${comments['nodes'].length} of ${String(comments['totalCount'])} comments fetched` });
        }
        const info = data['pageInfo'];
        if (info['hasNextPage'] !== true) { complete = true; break; }
        if (typeof info['endCursor'] !== 'string' || info['endCursor'] === after) { failures.push({ at, error: 'a next page without a new cursor' }); break; }
        after = info['endCursor'];
      }
      return { viewerPermission, complete, issues, failures };
    },
    solved: (repo, numbers) => {
      const issues = new Map<number, SolvedIssue>();
      let full = repo;
      for (let i = 0; i < numbers.length; i += 50) {
        const part = numbers.slice(i, i + 50);
        const query = `nameWithOwner ${part.map((n) => `i${n}: issue(number: ${n}) { ${SOLVED_FIELDS} }`).join(' ')}`;
        const repository = aliased(repo, query);
        full = String(repository['nameWithOwner']);
        for (const n of part) {
          const raw = repository[`i${n}`];
          if (isObject(raw)) {
            const item = raw as unknown as RawSolvedIssue;
            issues.set(n, { title: item.title, body: item.body, labels: item.labels.nodes.map((l) => l.name), closedBy: item.closedByPullRequestsReferences.nodes.map(solvedPr) });
          }
        }
      }
      return { repo: full, issues };
    },
    updatedSince: (repo, since, limit) => JSON.parse(gh('api', `repos/${repo}/issues?state=all&since=${since}&per_page=${limit}`, '--jq', '[.[] | {number, url: .html_url, title, user: {login: .user.login}, labels: [.labels[].name], createdAt: .created_at, pullRequest: (.pull_request != null)}]')),
    view: (repo, n) => {
      const issue = JSON.parse(gh('issue', 'view', String(n), '-R', repo, '--json', VIEWED)) as Omit<Issue, 'milestone'> & { milestone: { title: string } | null };
      return { ...issue, stateReason: issue.stateReason || null, milestone: issue.milestone?.title ?? null };
    },
    read: (repo, n, withEditors = false) => {
      const item = JSON.parse(gh('api', `repos/${repo}/issues/${n}`, '--jq', `${POST} + {number, title, state: (.state | ascii_upcase), labels: [.labels[] | {name}], repo: (.repository_url | sub("^.*/repos/"; "")), pullRequest: (.pull_request != null)}`)) as Omit<Item, 'editors'>;
      // The body's and the title's editors, which only GraphQL names; unknown unless asked for, or where the answer names none or is cut short. A failed call throws, as a failed read does.
      if (!withEditors) return { ...item, editors: [UNKNOWN_EDITOR] };
      const [owner = '', name = ''] = repo.split('/');
      const text = (JSON.parse(gh('api', 'graphql', '-f', `query=${EDITS_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`)) as { data?: { repository?: { issueOrPullRequest?: ItemEdits | null } | null } }).data?.repository?.issueOrPullRequest;
      return { ...item, editors: itemEditors(text) };
    },
    closing: (repo, n) => {
      const issue = issueOf<Closing>(repo, n, CLOSING);
      return issue && { state: issue.state, labels: issue.labels.nodes.map((l) => l.name), closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    issue: (repo, n) => {
      const issue = issueOf<IssueNode>(repo, n, ISSUE);
      return issue && { state: issue.state, title: issue.title, body: issue.body, createdAt: issue.createdAt, updatedAt: issue.updatedAt, labels: issue.labels.nodes.map((l) => l.name), ...(issue.assignees ? { assignees: issue.assignees.nodes.map((a) => a.login) } : {}), closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    labelled: (items) => {
      const query = `query { ${items.map(({ repo, number }, j) => {
        const [owner = '', name = ''] = repo.split('/');
        return `t${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issueOrPullRequest(number: ${number}) { ... on Issue { ${LABELED} } ... on PullRequest { ${LABELED} } } }`;
      }).join(' ')} }`;
      // gh exits 1 on an answer with errors, such as an issue gone, whose data still holds the others; any other failure keeps gh's error.
      let data: LabeledAnswer['data'];
      try { data = (JSON.parse(gh('api', 'graphql', '-f', `query=${query}`)) as LabeledAnswer).data; } catch (e) {
        try { data = (JSON.parse(String((e as { stdout?: unknown }).stdout ?? '')) as LabeledAnswer).data; } catch { throw e; }
        if (!data) throw e;
      }
      return items.map((_, j) => {
        const item = data?.[`t${j}`]?.issueOrPullRequest;
        // A list GitHub answers null for reads as empty, so it fails no other item of the read.
        return item ? { labels: (item.labels?.nodes ?? []).map((l) => l.name), added: (item.timelineItems?.nodes ?? []).flatMap((e) => (e?.label ? [{ label: e.label.name, labelUpdatedAt: e.label.updatedAt, at: e.createdAt, actor: actorLogin(e.actor) }] : [])) } : null;
      });
    },
    origins: (repo, numbers) => {
      const found = aliased(repo, numbers.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { ${ORIGIN} } ... on PullRequest { ${ORIGIN} } }`).join(' '));
      return new Map(numbers.flatMap((n) => {
        const o = found[`i${n}`] as RawOrigin | null | undefined;
        // Labels GitHub answers null for were not read: the item is left out, to be read again.
        if (!o?.labels) return [];
        const author = actorLogin(o.author);
        return [[n, { title: o.title, author, association: o.authorAssociation, bot: author?.endsWith('[bot]') === true, labels: o.labels.nodes.map((l) => l.name), body: o.body }] as const];
      }));
    },
    id: (repo, n) => gh('api', `repos/${repo}/issues/${n}`, '--jq', '.id').trim(),
    lastComment: (repo, n) => gh('issue', 'view', String(n), '-R', repo, '--json', 'comments', '--jq', '.comments[-1].body // ""'),

    create: (repo, title, labels, body) => run(['issue', 'create', '-R', repo, '--title', title, ...labels.flatMap((l) => ['--label', l]), '--body-file', '-'], body).trim(),
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      run(['issue', 'edit', String(n), '-R', repo, ...(title === undefined ? [] : ['--title', title]), ...addLabels.flatMap((l) => ['--add-label', l]), ...removeLabels.flatMap((l) => ['--remove-label', l]),
        ...(milestone === undefined ? [] : milestone === null ? ['--remove-milestone'] : ['--milestone', milestone]), ...(body === undefined ? [] : ['--body-file', '-'])], body);
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      gh('issue', 'close', String(n), '-R', repo, ...(duplicateOf !== undefined ? ['--duplicate-of', String(duplicateOf)] : reason !== undefined ? ['--reason', reason] : []), ...(comment === undefined ? [] : ['--comment', comment]));
    },
    reopen: (repo, n) => { gh('issue', 'reopen', String(n), '-R', repo); },
    // An older gh lacks --duplicate-of.
    canCloseAsDuplicate: () => gh('issue', 'close', '--help').includes('--duplicate-of'),

    addLabel: (repo, n, name) => { gh('api', '-X', 'POST', `repos/${repo}/issues/${n}/labels`, '-f', `labels[]=${name}`); },
    removeLabel: (repo, n, name) => { gh('api', '-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`); },
    createLabel: (repo, { name, description, color }) => { gh('label', 'create', name, '-R', repo, ...(color === undefined ? [] : ['--color', color]), '--description', description); },

    login: () => gh('api', 'user', '--jq', '.login').trim(),
    viewerPermission: (repo) => gh('repo', 'view', repo, '--json', 'viewerPermission', '--jq', '.viewerPermission').trim(),
    comments: (repo, n, cached) => attributed(gh, read<Omit<Post, 'editors'> & { node: string; edited: boolean }>(repo, n, 'comments', `.[] | ${POST} + {${NODE(CHANGED)}}`, cached)),
    comment: (repo, n, body) => run(['issue', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    // GitHub serves an upload by its link to a browser's login alone, but signs the link in Markdown it renders for a login that may see it.
    picture: (repo, link, ms) => {
      const upload = /^https:\/\/([^/?#]+)\/user-attachments\/assets\/[0-9a-f-]{36}$/i.exec(link);
      if (!upload || upload[1]!.toLowerCase() !== githubHost()) return null;
      const signed = /"(https:\/\/private-user-images\.githubusercontent\.com\/[^"\s]+)"/.exec(run(['api', 'markdown', '-f', `text=![](${link})`, '-f', 'mode=gfm', '-f', `context=${repo}`], undefined, ms))?.[1];
      if (!signed) throw new Error('GitHub gave no signed link for it');
      return { url: signed.replaceAll('&amp;', '&'), headers: {} };
    },
    questionRead: (repo, n, label) => questionRead(gh, repo, n, label),
    triggerEvents: githubIssueEvents((path, jq, newest) => conditional(run, path, jq, newest), list),
    events: (repo, n, cached) => read(repo, n, 'events', `.[] | ${EVENT}`, cached),
    timeline: (repo, n) => read(repo, n, 'timeline', `.[] | ${EVENT}`, false),

    labelNames: (repo) => {
      // gh prints nothing, not [], for a repository without labels.
      const out = gh('label', 'list', '-R', repo, '--limit', '1000', '--json', 'name').trim();
      try { return (JSON.parse(out || '[]') as { name: string }[]).map((l) => l.name); } catch (e) { throw new Error(`gh label list -R ${repo}: ${escaped((e as Error).message)}`); }
    },
    blockers: (repo, n, cached) => read(repo, n, 'dependencies/blocked_by', `.[] | ${BLOCKER} + {stateReason: (.state_reason // null | if . then ascii_upcase else . end)}`, cached),
    blocking: (repo, n) => read(repo, n, 'dependencies/blocking', `.[] | ${BLOCKER}`, false),
    addBlocker: (repo, n, id) => {
      if (!/^\d+$/.test(id)) throw new Error(`no issue id for blocker ${id}`);
      gh('api', '-X', 'POST', LIST(repo, n, 'dependencies/blocked_by'), '-F', `issue_id=${id}`);
    },
    removeBlocker: (repo, n, id) => {
      if (!/^\d+$/.test(id)) throw new Error(`no issue id for blocker ${id}`);
      gh('api', '-X', 'DELETE', `${LIST(repo, n, 'dependencies/blocked_by')}/${id}`);
    },
  };
};
