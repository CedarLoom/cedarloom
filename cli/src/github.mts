// The cedarloom command's GitHub calls, through gh: the repository and issue reads and writes, by what they do.
import type { SpawnSyncOptions } from 'node:child_process';
import { gate, run, started } from './process.mts';

const GH_LIMITS = { timeout: 60_000, killSignal: 'SIGKILL' } as const;
const ghOut = (args: string[], out: ReturnType<typeof run>) => {
  if (out.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')}: ${out.stderr.split('\n')[0] || `exit status ${out.status}`}`);
  return out.stdout;
};
// gh run to its end, its status, stdout and stderr.
const ghRan = (args: string[], options: SpawnSyncOptions = {}) => run('gh', args, { ...GH_LIMITS, ...options });
// gh's stdout; a failed call throws with gh's first error line.
const gh = (...args: string[]) => ghOut(args, ghRan(args));
// gh calls of this process run at most 8 at once: GitHub allows 100 concurrent requests across REST and GraphQL
// (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), and a running watcher shares them.
const ghGate = gate(8);
const ghStarted = (args: string[]) => ghGate(() => started('gh', args, GH_LIMITS));
// gh, without waiting for the call, so several run at once.
const ghAsync = async (...args: string[]) => ghOut(args, await ghStarted(args));
const lines = <T,>(out: string) => out.split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

// Whether repo is a fork.
export const isFork = (repo: string) => gh('repo', 'view', repo, '--json', 'isFork', '--jq', '.isFork').trim() === 'true';
// The tag of repo's newest release, as gh release view reads it; doctor's comparison gives it 15 seconds and no gate.
export const releaseTag = (repo: string) => ghRan(['release', 'view', '-R', repo, '--json', 'tagName', '--jq', '.tagName']);
export const releaseTagQuick = (repo: string) => started('gh', ['release', 'view', '--repo', repo, '--json', 'tagName', '--jq', '.tagName'], { timeout: 15_000, killSignal: 'SIGKILL' });
// The tag of repo's latest release, as the REST API names it.
export const latestReleaseTag = (repo: string) => ghAsync('api', `repos/${repo}/releases/latest`, '--jq', '.tag_name');
// The gh login.
export const login = () => ghStarted(['api', 'user', '--jq', '.login']);
// The REST read of repo's rulesets, whose stderr says when the plan hides them.
export const rulesetsRead = (repo: string) => ghStarted(['api', `repos/${repo}/rulesets`, '--jq', 'length']);
// A GraphQL query of repository fields under aliases, as gh answers it: gh prints the data it read when an alias fails.
export const repositoriesQuery = (query: string) => ghStarted(['api', 'graphql', '-f', `query=${query}`]);

// As the watcher lists an owner's repositories (DISCOVER and watchable in the plugin's watcher).
const DISCOVER = 'query($owner: String!, $endCursor: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER]) { nodes { nameWithOwner isArchived isFork viewerPermission } pageInfo { hasNextPage endCursor } } } }';
export type Listed = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };
export const ownerRepositories = async (owner: string) => lines<Listed>(await ghAsync('api', 'graphql', '--paginate', '-f', `query=${DISCOVER}`, '-f', `owner=${owner}`, '--jq', '.data.repositoryOwner.repositories.nodes[]'));

// The head repository of a GitHub Actions run, empty for a deleted one.
export const runHeadRepository = (repo: string, id: number) => ghStarted(['api', `repos/${repo}/actions/runs/${id}`, '--jq', '.head_repository.full_name // ""']);
// The fields of pull request n, as gh pr view reads them.
export const pullRequest = async <T,>(repo: string, n: number, fields: string) => JSON.parse(await ghAsync('pr', 'view', String(n), '-R', repo, '--json', fields)) as T;
// Each commit's signature verification of pull request n, as GitHub lists them (its first 250 commits).
export const commitsVerified = async (repo: string, n: number) => (await ghAsync('api', '--paginate', `repos/${repo}/pulls/${n}/commits?per_page=100`, '--jq', '.[].commit.verification.verified')).split('\n').filter(Boolean);
const THREADS = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { nodes { isResolved } pageInfo { hasNextPage endCursor } } } } }';
// The count of pull request n's unresolved review threads.
export async function unresolvedThreadCount(repo: string, n: number) {
  const [owner = '', name = ''] = repo.split('/');
  const pages = await ghAsync('api', 'graphql', '--paginate', '-f', `query=${THREADS}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`, '--jq', '[.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not)] | length');
  return pages.split('\n').filter(Boolean).reduce((sum, page) => sum + Number(page), 0);
}
// The ruleset rules that apply to branch.
export const branchRules = async <T,>(repo: string, branch: string) => lines<T>(await ghAsync('api', '--paginate', `repos/${repo}/rules/branches/${encodeURIComponent(branch)}`, '--jq', '.[]'));
// Squash-merges pull request n at head; gh may only turn auto-merge on or queue it.
export const mergePullRequest = (repo: string, n: number, head: string) => ghAsync('pr', 'merge', String(n), '-R', repo, '--squash', '--match-head-commit', head);
export const disableAutoMerge = (repo: string, n: number) => ghAsync('pr', 'merge', String(n), '-R', repo, '--disable-auto');
// A GraphQL query with the gh login's open pull requests and those merged since from, as the searches $open and $merged; gh exits 1
// when an alias fails and still prints the rest.
export const pullRequestSearch = (query: string, from: string) => ghRan(['api', 'graphql', '-f', `query=${query}`, '-f', 'open=is:pr is:open archived:false author:@me', '-f', `merged=is:pr is:merged author:@me merged:>=${from}`]);

// The JSON of repo's label names, as gh label list prints it.
export const labelNames = (repo: string) => gh('label', 'list', '-R', repo, '--limit', '1000', '--json', 'name');
// The issue and its repository as the start checks of ready read them, with the cedarloom.json of the default branch.
const READY_READ = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { nameWithOwner isArchived isFork viewerPermission object(expression: "HEAD:cedarloom.json") { ... on Blob { text isTruncated } } issue(number: $n) { state labels(first: 100) { nodes { name } } } } }';
type ReadyRead = Listed & { object: { text?: string | null; isTruncated?: boolean } | null; issue: { state: string; labels: { nodes: { name: string }[] } } };
export const readyRead = (repo: string, n: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return (JSON.parse(gh('api', 'graphql', '-f', `query=${READY_READ}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`)) as { data: { repository: ReadyRead } }).data.repository;
};
// Adds label to issue n.
export const addIssueLabel = (repo: string, n: string, label: string) => gh('issue', 'edit', n, '-R', repo, '--add-label', label);
// Files an issue: gh's status, the new issue's number on stdout and its stderr.
export const createIssue = (repo: string, title: string, body: string) => ghRan(['api', `repos/${repo}/issues`, '--input', '-', '--jq', '.number'], { input: JSON.stringify({ title, body }) });
// Posts a comment on issue or pull request n: gh's status, the new comment's URL on stdout and its stderr.
export const postIssueComment = (repo: string, n: string, body: string) => ghRan(['api', `repos/${repo}/issues/${n}/comments`, '--input', '-', '--jq', '.html_url'], { input: JSON.stringify({ body }) });
// The title, state and labels of issue n.
export const issueView = async (repo: string, n: number) => JSON.parse(await ghAsync('issue', 'view', String(n), '-R', repo, '--json', 'title,state,labels')) as { title: string; state: string; labels: { name: string }[] };

type CommentNode = { id: string; fullDatabaseId?: string | null; url: string; createdAt: string; body: string; author: { login: string } | null; authorAssociation: string };
type TimelineNode = { kind: string; createdAt?: string; label?: { name: string } | null } | null;
type EditNode = { editedAt: string; editor: { login: string } | null; diff: string | null } | null;
type ReviewNode = { author: { login: string } | null; authorAssociation: string; body: string | null; submittedAt: string | null; state: string; comments?: { nodes: ({ author: { login: string } | null; authorAssociation: string; body: string | null; createdAt: string } | null)[] } } | null;
type PageInfo = { hasPreviousPage: boolean; startCursor: string | null };
type AnswerItemNode = {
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
const COMMENT_FIELDS = 'id fullDatabaseId url createdAt body author { login } authorAssociation';
const TIMELINE_FIELDS = 'kind: __typename ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }';
const ANSWER_READ = `query($owner: String!, $name: String!, $n: Int!) {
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
const ANSWER_COMMENTS_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
      ... on PullRequest { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
    }
  }
}`;
const ANSWER_TIMELINE_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
      ... on PullRequest { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
    }
  }
}`;

export type AnswerRead = {
  repo: string;
  viewer: string;
  viewerPermission: string | null;
  kind: 'Issue' | 'PullRequest';
  state: string;
  labels: string[];
  needsOwner: { labelled: string | null; unlabelled: string | null };
  issue: { id: string; databaseId: string | null; url: string; author: string | null; body: string; at: string; edits?: { editedAt: string; editor: string | null; diff: string | null }[]; editsTruncated?: boolean };
  comments: { id: string; databaseId: string | null; url: string; author: string | null; association: string; body: string; at: string }[];
  reviews: { author: string | null; association: string; body: string; at: string; state?: string }[];
};

const toComment = (c: CommentNode) => ({
  id: c.id,
  databaseId: c.fullDatabaseId ?? null,
  url: c.url,
  author: c.author?.login ?? null,
  association: c.authorAssociation,
  body: c.body,
  at: c.createdAt,
});

// GraphQL reads for answerRead can hold up to 100 comments and 50 reviews: 64 MiB avoids Node's 1 MiB spawnSync default.
const ghLarge = (...args: string[]) => ghOut(args, ghRan(args, { maxBuffer: 64 << 20 }));

// Live GraphQL read of an issue or pull request for `cedarloom answer`, paging backwards through comments and label events when needed.
export function answerRead(repo: string, n: string): AnswerRead {
  const [owner = '', name = ''] = repo.split('/');
  const res = JSON.parse(ghLarge('api', 'graphql', '-f', `query=${ANSWER_READ}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`)) as {
    data?: { viewer?: { login?: string | null }; repository?: { nameWithOwner: string; viewerPermission: string | null; issueOrPullRequest: AnswerItemNode | null } | null };
  };
  const repository = res.data?.repository;
  const item = repository?.issueOrPullRequest;
  if (!repository || !item || (item.kind !== 'Issue' && item.kind !== 'PullRequest')) {
    throw new Error(`${repo}#${n}: pull request or issue not found`);
  }
  const labels = item.labels.nodes.map((l) => l.name);
  const canContinue = item.state === 'OPEN'
    && labels.some((l) => l.toLowerCase() === 'needs-owner')
    && ['ADMIN', 'MAINTAIN', 'WRITE'].includes(repository.viewerPermission ?? '');

  const commentPages: CommentNode[][] = [item.comments.nodes.filter((c): c is CommentNode => c !== null)];
  let commentPage = item.comments.pageInfo;
  while (canContinue && commentPage.hasPreviousPage && typeof commentPage.startCursor === 'string') {
    const prev = commentPage.startCursor;
    const next = JSON.parse(ghLarge('api', 'graphql', '-f', `query=${ANSWER_COMMENTS_PAGE}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`, '-f', `before=${prev}`)) as {
      data?: { repository?: { issueOrPullRequest?: { comments?: { pageInfo: PageInfo; nodes: (CommentNode | null)[] } } | null } | null };
    };
    const page = next.data?.repository?.issueOrPullRequest?.comments;
    if (!page) break;
    commentPages.push(page.nodes.filter((c): c is CommentNode => c !== null));
    if (page.pageInfo.startCursor === prev) break;
    commentPage = page.pageInfo;
  }
  const commentNodes = commentPages.toReversed().flat();

  let labelled: string | null = null;
  let unlabelled: string | null = null;
  const scanTimeline = (nodes: TimelineNode[]) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || !node.createdAt || node.label?.name.toLowerCase() !== 'needs-owner') continue;
      if (node.kind === 'LabeledEvent' && labelled === null) labelled = node.createdAt;
      else if (node.kind === 'UnlabeledEvent' && unlabelled === null) unlabelled = node.createdAt;
    }
  };
  scanTimeline(item.timelineItems.nodes);
  let timelinePage = item.timelineItems.pageInfo;
  while (canContinue && (labelled === null || unlabelled === null) && timelinePage.hasPreviousPage && typeof timelinePage.startCursor === 'string') {
    const prev = timelinePage.startCursor;
    const next = JSON.parse(ghLarge('api', 'graphql', '-f', `query=${ANSWER_TIMELINE_PAGE}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`, '-f', `before=${prev}`)) as {
      data?: { repository?: { issueOrPullRequest?: { timelineItems?: { pageInfo: PageInfo; nodes: TimelineNode[] } } | null } | null };
    };
    const page = next.data?.repository?.issueOrPullRequest?.timelineItems;
    if (!page) break;
    scanTimeline(page.nodes);
    if (page.pageInfo.startCursor === prev) break;
    timelinePage = page.pageInfo;
  }

  const reviews: AnswerRead['reviews'] = [];
  for (const rev of item.reviews?.nodes ?? []) {
    if (!rev || rev.state === 'PENDING') continue;
    if (rev.submittedAt !== null) {
      reviews.push({ author: rev.author?.login ?? null, association: rev.authorAssociation, body: rev.body ?? '', at: rev.submittedAt, state: rev.state });
    }
    for (const rc of rev.comments?.nodes ?? []) {
      if (!rc) continue;
      // An inline comment drafted in a pending review keeps its draft createdAt after the review submits; use the later time.
      const at = rev.submittedAt !== null && Date.parse(rev.submittedAt) > Date.parse(rc.createdAt) ? rev.submittedAt : rc.createdAt;
      reviews.push({ author: rc.author?.login ?? null, association: rc.authorAssociation, body: rc.body ?? '', at });
    }
  }

  const edits = item.kind === 'Issue'
    ? (item.userContentEdits?.nodes ?? []).filter((e): e is NonNullable<EditNode> => e !== null).map((e) => ({
      editedAt: e.editedAt,
      editor: e.editor?.login ?? null,
      diff: e.diff ?? null,
    }))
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
    needsOwner: { labelled, unlabelled },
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
    comments: commentNodes.map(toComment),
    reviews,
  };
}
