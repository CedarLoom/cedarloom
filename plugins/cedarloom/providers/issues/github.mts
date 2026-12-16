// The GitHub issue provider (contract.mts), through gh. It owns no runner and no budget: it runs on a runner of
// providers/repository/github.mts. In the watcher that is the one budget, which counts and gates issue and repository calls alike.
import { conditional, parsed } from '../repository/github.mts';
import type { Run } from '../repository/contract.mts';
import type { ClosingPullRequest, Issue, IssueProvider, ListedIssue } from './contract.mts';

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
const LABELED = 'labels(first: 50) { nodes { name } } timelineItems(itemTypes: LABELED_EVENT, last: 50) { nodes { ... on LabeledEvent { createdAt label { name updatedAt } actor { login } } } }';
type Labeled = { labels: { nodes: { name: string }[] } | null; timelineItems: { nodes: ({ createdAt: string; label: { name: string; updatedAt: string } | null; actor: { login: string } | null } | null)[] | null } | null } | null;
type LabeledAnswer = { data?: Record<string, { issueOrPullRequest: Labeled } | null> | null };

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
        return item ? { labels: (item.labels?.nodes ?? []).map((l) => l.name), added: (item.timelineItems?.nodes ?? []).flatMap((e) => (e?.label ? [{ label: e.label.name, labelUpdatedAt: e.label.updatedAt, at: e.createdAt, actor: e.actor?.login ?? null }] : [])) } : null;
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
