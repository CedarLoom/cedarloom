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
// The title, state and labels of issue n.
export const issueView = async (repo: string, n: number) => JSON.parse(await ghAsync('issue', 'view', String(n), '-R', repo, '--json', 'title,state,labels')) as { title: string; state: string; labels: { name: string }[] };
