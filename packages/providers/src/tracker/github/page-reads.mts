// What the pages show of the watched repositories beside their open pull requests (pageReads, projectFacts), in one GraphQL read each.
import type { Blocker, CheckState, PageAsk, PageRead, ProjectFacts } from '@cedarloom/contracts/tracker';
import { type Actor, actorLogin } from './editors.mts';

type Nodes<T> = { nodes: T[] };
type Blocks = { blocking: Nodes<{ number: number; state: string; repository: { nameWithOwner: string } }> };
const BLOCKING = 'blocking(first: 50) { nodes { number state repository { nameWithOwner } } }';
const ISSUE = `number title state url createdAt updatedAt labels(first: 100) { nodes { name } } ${BLOCKING}`;
type IssueNode = Blocks & { number: number; title: string; state: string; url: string; createdAt: string; updatedAt: string; labels: Nodes<{ name: string }> };
// An issue's state and a pull request's are two types, which one query may not give the same name.
const ITEM = `... on Issue { title state ${BLOCKING} } ... on PullRequest { title pull: state }`;
type ItemNode = { title: string; state?: string; pull?: string } & Partial<Blocks>;
const CLOSES = `closingIssuesReferences(first: 20) { nodes { number repository { nameWithOwner } ${BLOCKING} } }`;
// shortcut: the newest 100 comments; page through them once a pull request with more must count its follow-ups.
const COMMENTS = 'comments(last: 100) { nodes { author { __typename login } body } }';
// GitHub refuses a query that may answer with over 500,000 nodes, each list counted as long as asked, times the lists around it.
const NODES = 400_000;
const nodesOf = ({ labels, items, pulls, comments }: PageAsk) =>
  labels.reduce((n, l) => n + l.first * (1 + 100 + 50), 0) + items.length * 50 + pulls.length * (20 + 20 * 50) + comments.length * 100 + 40;
type PullNode = { closingIssuesReferences: Nodes<Blocks & { number: number; repository: { nameWithOwner: string } }>; comments?: Nodes<{ author: Actor | null; body: string }> };
// The newest tags compared with the default branch's head hold the commits since the latest release's tag.
const FACTS = 'open: issues(states: OPEN) { totalCount } latestRelease { tagName publishedAt url } defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } } '
  + 'merged: pullRequests(states: MERGED, first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title url mergedAt baseRefName author { login } } } '
  + 'refs(refPrefix: "refs/tags/", first: 10, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { name compare(headRef: "HEAD") { aheadBy } } }';
type FactsNode = {
  open: { totalCount: number }; latestRelease: { tagName: string; publishedAt: string | null; url: string } | null;
  defaultBranchRef: { name: string; target: { statusCheckRollup?: { state: string } | null } | null } | null;
  merged: Nodes<{ number: number; title: string; url: string; mergedAt: string; baseRefName: string; author: { login: string } | null }>;
  refs: Nodes<{ name: string; compare: { aheadBy: number } | null }>;
};
const FILE = 'file: object(expression: "HEAD:cedarloom.json") { ... on Blob { text isTruncated } }';
type FileNode = { file?: { text?: string | null; isTruncated?: boolean } | null };

function factsOf(r: FactsNode): ProjectFacts {
  const { latestRelease: release, defaultBranchRef: branch } = r;
  const latest = r.merged.nodes.filter((p) => p.baseRefName === branch?.name).toSorted((a, b) => b.mergedAt.localeCompare(a.mergedAt))[0];
  const checks: CheckState = branch?.target?.statusCheckRollup?.state ?? null;
  return {
    openIssues: r.open.totalCount,
    release: release && { tag: release.tagName, published: release.publishedAt, url: release.url },
    unreleased: r.refs.nodes.find((t) => t.name === release?.tagName)?.compare?.aheadBy ?? null,
    defaultBranch: branch?.name ?? null, checks,
    latestMerged: latest ? { number: latest.number, title: latest.title, author: latest.author?.login ?? null, merged: latest.mergedAt, url: latest.url } : null,
  };
}
// The answer to fields of each repository, null for one GitHub does not find. gh exits 1 on an answer with errors, such as an issue
// gone, whose data still holds the rest; any other failure keeps gh's error.
function repositories(gh: (...args: string[]) => string, asks: { repo: string; fields: string }[]): (Record<string, unknown> | null)[] {
  if (!asks.length) return [];
  const query = `query { ${asks.map(({ repo, fields }, j) => {
    const [owner = '', name = ''] = repo.split('/');
    return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} }`;
  }).join(' ')} }`;
  type Doc = { data?: Record<string, Record<string, unknown> | null> | null };
  let data: Doc['data'];
  try { data = (JSON.parse(gh('api', 'graphql', '-f', `query=${query}`)) as Doc).data; } catch (e) {
    try { data = (JSON.parse(String((e as { stdout?: unknown }).stdout ?? '')) as Doc).data; } catch { throw e; }
    if (!data) throw e;
  }
  return asks.map((_, j) => data?.[`r${j}`] ?? null);
}

export const projectFacts = (gh: (...args: string[]) => string, repos: string[]): (ProjectFacts | null)[] =>
  repositories(gh, repos.map((repo) => ({ repo, fields: FACTS }))).map((r) => r && factsOf(r as FactsNode));

export const pageReads = (gh: (...args: string[]) => string, asks: PageAsk[]): (PageRead | null)[] => {
  const fields = asks.map(({ repo, labels, items, pulls, comments, facts }) => ({ repo, fields: [
    ...labels.map(({ name, first }, k) => `l${k}: issues(states: OPEN, labels: [${JSON.stringify(name)}], first: ${first}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount nodes { ${ISSUE} } }`),
    ...items.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { ${ITEM} }`),
    ...pulls.map((n) => `p${n}: pullRequest(number: ${n}) { ${CLOSES}${comments.includes(n) ? ` ${COMMENTS}` : ''} }`),
    'nameWithOwner',
    ...(facts ? [FACTS, FILE] : []),
  ].join(' ') }));
  const found: ReturnType<typeof repositories> = [];
  while (found.length < asks.length) {
    let end = found.length, nodes = 0;
    do nodes += nodesOf(asks[end++]!); while (end < asks.length && nodes + nodesOf(asks[end]!) <= NODES);
    found.push(...repositories(gh, fields.slice(found.length, end)));
  }
  return asks.map(({ repo, labels, items, pulls, facts }, j): PageRead | null => {
    const r = found[j];
    if (!r) return null;
    const blocking = new Map<string, PageRead['blocking'][number]>();
    const blocks = (at: string, number: number, { blocking: { nodes } }: Blocks) => blocking.set(`${at.toLowerCase()}#${number}`, { repo: at, number, blocks: nodes.map((b): Blocker => ({ repo: b.repository.nameWithOwner, number: b.number, state: b.state })) });
    const pullOf = (n: number) => { const p = r[`p${n}`] as PullNode | null | undefined; return p ? [{ number: n, p }] : []; };
    const { file } = r as FileNode;
    return {
      issues: labels.map(({ first }, k) => {
        const { totalCount, nodes } = r[`l${k}`] as Nodes<IssueNode> & { totalCount: number };
        return first < 100 && totalCount > first ? null : nodes.map((i) => {
          blocks(repo, i.number, i);
          return { number: i.number, title: i.title, state: i.state, url: i.url, labels: i.labels.nodes, createdAt: i.createdAt, updatedAt: i.updatedAt };
        });
      }),
      items: items.flatMap((n) => {
        const i = r[`i${n}`] as ItemNode | null | undefined;
        if (!i) return [];
        blocks(repo, n, { blocking: i.blocking ?? { nodes: [] } });
        return [{ number: n, title: i.title, state: i.state ?? i.pull ?? '' }];
      }),
      closing: pulls.flatMap(pullOf).map(({ number, p }) => ({ number, issues: p.closingIssuesReferences.nodes.map((i) => {
        blocks(i.repository.nameWithOwner, i.number, i);
        return { repo: i.repository.nameWithOwner, number: i.number };
      }) })),
      comments: pulls.flatMap(pullOf).flatMap(({ number, p }) => (p.comments ? [{ number, comments: p.comments.nodes.map((c) => ({ author: actorLogin(c.author), body: c.body })) }] : [])),
      blocking: [...blocking.values()],
      ...(facts ? { facts: factsOf(r as unknown as FactsNode), file: !file || !('text' in file) ? null : typeof file.text !== 'string' || file.isTruncated ? false : file.text } : {}),
    };
  });
};
