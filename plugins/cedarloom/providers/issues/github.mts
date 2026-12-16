// The GitHub issue provider (contract.mts), through gh. It owns no runner and no budget: it runs on a runner of
// providers/repository/github.mts. In the watcher that is the one budget, which counts and gates issue and repository calls alike.
import { escaped, RATE_LIMIT } from '../../watcher/policy.mjs';
import { conditional, parsed } from '../repository/github.mts';
import type { Run } from '../repository/contract.mts';
import type { ClosingPullRequest, Issue, IssueInventory, IssueProvider, ListedIssue, SolvedIssue, SolvedPullRequest } from './contract.mts';

// The path of an issue's or pull request's list of comments, events or blockers.
const LIST = (repo: string, n: number, list: string) => `repos/${repo}/issues/${n}/${list}`;

const CLOSING = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { number state headRefName headRefOid isCrossRepository } } } } }';
type Closing = { state: string; labels: { nodes: { name: string }[] }; closedByPullRequestsReferences: { nodes: ClosingPullRequest[] } };
const ISSUE = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state title createdAt updatedAt body labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 50) { nodes { state isCrossRepository } } } } }';
type IssueNode = { state: string; title: string; createdAt: string; updatedAt: string; body: string; labels: { nodes: { name: string }[] }; closedByPullRequestsReferences: { nodes: { state: string; isCrossRepository: boolean }[] } };
// A REST comment or issue as a Post, its event as an IssueEvent, and an issue as a Blocker.
const POST = '{author: .user.login, association: .author_association, body: (.body // ""), at: .created_at, url: .html_url}';
const EVENT = '{event, label: (.label.name // null), actor: (.actor.login // null), at: .created_at}';
const BLOCKER = '{repo: (.repository_url | sub("^.*/repos/"; "")), number, state: (.state | ascii_upcase)}';
// The gh issue list and gh issue view fields of ListedIssue and Issue.
const LISTED = 'number,title,state,body,url,labels,createdAt,updatedAt,closedAt';
const VIEWED = 'state,stateReason,title,body,labels,milestone,createdAt,updatedAt';
// gh prints a time not yet set as null or as the zero time.
const time = (at: string | null) => (at && !at.startsWith('0001-') ? at : null);
// gh's error for an issue that is deleted, moved or no issue.
const NO_ISSUE = /Could not resolve to an issue/i;
// An issue's or pull request's labels and its newest labeled events.
const LABELED = 'labels(first: 50) { nodes { name } } timelineItems(itemTypes: LABELED_EVENT, last: 50) { nodes { ... on LabeledEvent { createdAt label { name updatedAt } actor { __typename login } } } }';
type Labeled = { labels: { nodes: { name: string }[] } | null; timelineItems: { nodes: ({ createdAt: string; label: { name: string; updatedAt: string } | null; actor: { __typename?: string; login: string } | null } | null)[] | null } | null } | null;
type LabeledAnswer = { data?: Record<string, { issueOrPullRequest: Labeled } | null> | null };
// A backlog inventory page: 50 issues per GraphQL call, ordered oldest first, with their first 100 comments and 20 closing PRs.
const INVENTORY_PAGE = 50;
const INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { __typename login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { __typename login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
const INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`;
// Bench task issues: 50 to a GraphQL call, each with its closing pull requests' commits and first 100 changed files.
const SOLVED_FIELDS = 'title body closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { title merged mergedAt baseRefOid mergeCommit { oid } baseRepository { nameWithOwner } changedFiles files(first: 100) { nodes { path changeType } } } }';
type RawSolvedPr = { title: string; merged: boolean; mergedAt: string | null; baseRefOid: string; mergeCommit: { oid: string } | null; baseRepository: { nameWithOwner: string } | null; changedFiles: number; files: { nodes: { path: string; changeType: string }[] } | null };
type RawSolvedIssue = { title: string; body: string; closedByPullRequestsReferences: { nodes: RawSolvedPr[] } };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const botActor = (actor: unknown): unknown => (isObject(actor) && actor['__typename'] === 'Bot' && typeof actor['login'] === 'string'
  ? { ...actor, login: actor['login'].endsWith('[bot]') ? actor['login'] : `${actor['login']}[bot]` } : actor);
const normalizeAuthor = (node: Record<string, unknown>): Record<string, unknown> => {
  const author = botActor(node['author']);
  const comments = node['comments'];
  const normalizedComments = isObject(comments) && Array.isArray(comments['nodes'])
    ? { ...comments, nodes: comments['nodes'].map((c) => (isObject(c) ? { ...c, author: botActor(c['author']) } : c)) }
    : comments;
  return { ...node, ...(node['author'] === undefined ? {} : { author }), ...(comments === undefined ? {} : { comments: normalizedComments }) };
};
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};
const solvedPr = (p: RawSolvedPr): SolvedPullRequest => ({
  title: p.title, merged: p.merged, mergedAt: p.mergedAt, baseRefOid: p.baseRefOid,
  mergeCommit: p.mergeCommit?.oid ?? null, baseRepository: p.baseRepository?.nameWithOwner ?? null,
  changedFiles: p.changedFiles, files: (p.files?.nodes ?? []).map((f) => ({ path: f.path, deleted: f.changeType === 'DELETED' })),
});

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
  return {
    list: (repo, { state, label, search, limit }) => (JSON.parse(gh('issue', 'list', '-R', repo, ...(label === undefined ? [] : ['--label', label]), '--state', state, ...(search === undefined ? [] : ['--search', search]), '--limit', String(limit), '--json', LISTED)) as ListedIssue[])
      .map((i) => ({ ...i, closedAt: time(i.closedAt) })),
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
        for (const node of data['nodes']) {
          if (!isObject(node)) continue;
          issues.push(normalizeAuthor(node));
          const comments = node['comments'];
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
      const [owner = '', name = ''] = repo.split('/');
      const issues = new Map<number, SolvedIssue>();
      let full = repo;
      for (let i = 0; i < numbers.length; i += 50) {
        const part = numbers.slice(i, i + 50);
        const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner ${part.map((n) => `i${n}: issue(number: ${n}) { ${SOLVED_FIELDS} }`).join(' ')} } }`;
        // gh exits 1 when an alias fails and still prints the rest: that issue is left out.
        let out = '', failed = 'exit status 0';
        try { out = gh('api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`); } catch (e) {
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
        full = String(repository['nameWithOwner']);
        for (const n of part) {
          const raw = repository[`i${n}`];
          if (isObject(raw)) {
            const item = raw as unknown as RawSolvedIssue;
            issues.set(n, { title: item.title, body: item.body, closedBy: item.closedByPullRequestsReferences.nodes.map(solvedPr) });
          }
        }
      }
      return { repo: full, issues };
    },
    updatedSince: (repo, since, limit) => JSON.parse(gh('api', `repos/${repo}/issues?state=all&since=${since}&per_page=${limit}`, '--jq', '[.[] | {title, user: {login: .user.login}, labels: [.labels[].name]}]')),
    view: (repo, n) => {
      const issue = JSON.parse(gh('issue', 'view', String(n), '-R', repo, '--json', VIEWED)) as Omit<Issue, 'milestone'> & { milestone: { title: string } | null };
      return { ...issue, stateReason: issue.stateReason || null, milestone: issue.milestone?.title ?? null };
    },
    read: (repo, n) => JSON.parse(gh('api', `repos/${repo}/issues/${n}`, '--jq', `${POST} + {number, title, state: (.state | ascii_upcase), labels: [.labels[] | {name}], repo: (.repository_url | sub("^.*/repos/"; "")), pullRequest: (.pull_request != null)}`)),
    closing: (repo, n) => {
      const issue = issueOf<Closing>(repo, n, CLOSING);
      return issue && { state: issue.state, labels: issue.labels.nodes.map((l) => l.name), closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    issue: (repo, n) => {
      const issue = issueOf<IssueNode>(repo, n, ISSUE);
      return issue && { state: issue.state, title: issue.title, body: issue.body, createdAt: issue.createdAt, updatedAt: issue.updatedAt, labels: issue.labels.nodes.map((l) => l.name), closedBy: issue.closedByPullRequestsReferences.nodes };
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
        return item ? { labels: (item.labels?.nodes ?? []).map((l) => l.name), added: (item.timelineItems?.nodes ?? []).flatMap((e) => (e?.label ? [{ label: e.label.name, labelUpdatedAt: e.label.updatedAt, at: e.createdAt, actor: e.actor ? (e.actor.__typename === 'Bot' ? `${e.actor.login}[bot]` : e.actor.login) : null }] : [])) } : null;
      });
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
    createLabel: (repo, { name, description, color }, force = false) => { gh('label', 'create', name, '-R', repo, ...(force ? ['--force'] : []), ...(color === undefined ? [] : ['--color', color]), '--description', description); },

    comments: (repo, n, cached) => read(repo, n, 'comments', `.[] | ${POST}`, cached),
    comment: (repo, n, body) => run(['issue', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    commentPullRequest: (repo, n, body) => run(['pr', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    events: (repo, n, cached) => read(repo, n, 'events', `.[] | ${EVENT}`, cached),
    timeline: (repo, n) => read(repo, n, 'timeline', `.[] | ${EVENT}`, false),

    blockers: (repo, n, cached) => read(repo, n, 'dependencies/blocked_by', `.[] | ${BLOCKER}`, cached),
    addBlocker: (repo, n, id) => { gh('api', '-X', 'POST', LIST(repo, n, 'dependencies/blocked_by'), '-F', `issue_id=${id}`); },
    removeBlocker: (repo, n, id) => { gh('api', '-X', 'DELETE', `${LIST(repo, n, 'dependencies/blocked_by')}/${id}`); },
  };
};
