// A ready issue as one trusted value, for the coordinate skill: `node issue.mts <owner/repo> <number> --json`, run in the clone.
// Without a number it prints the repository and its default branch: { repo, base }, after the same name check.
// The pipeline's issue step: `node issue.mts <job folder>` writes the value to issue.json there (docs/pipeline.md).
// Code, not a session, decides whose text counts: the repository owner, a trustedAuthors login of the machine config and the default
// branch's cedarloom.json (never a clone's or a pull request's), or a member or collaborator with write access (precheck.mjs).
// A closed issue gives reason issue-closed, one by an untrusted author untrusted-issue, both without its text; neither starts anything.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from '../adapter/plain.mts';
import { REPO_NAME } from '../skills/workflow/config.mts';
import { hookFreeGit } from '../watcher/delete-branch.mjs';
import { BRANCH, escaped, repoOf, sh } from '../watcher/policy.mjs';
import { readJob, writeJson } from './job.mts';
import { retried } from './network.mts';
import type { Outcome } from './outcome.mts';
import { trusts, writers } from './precheck.mjs';
import { byAgent } from './thread.mjs';

const LOADER = fileURLToPath(new URL('../skills/workflow/config.mts', import.meta.url));
const USAGE = 'usage: node issue.mts <owner/repo> [<number>] --json | node issue.mts <job folder>';
const CONFIG = 'query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner defaultBranchRef { name } object(expression: "HEAD:cedarloom.json") { ... on Blob { text isTruncated } } } }';

// An issue or a comment as the REST API gives it; user null for a deleted account.
type Item = { user: { login: string } | null; author_association: string; body: string | null; created_at: string; html_url: string };
type Issue = Item & { number: number; title: string; state: string; labels: { name: string }[]; repository_url: string; pull_request?: unknown };
type Entry = { kind: 'body' | 'comment'; author: string | null; at: string; url: string; agent: boolean; text: string };

// The branch of an issue: fix for a bug label, else feat, and a slug of the title in lower-case letters, digits and hyphens.
function branchOf(number: number, title: string, labels: string[]): string {
  const slug = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  return `${labels.some((l) => l.toLowerCase() === 'bug') ? 'fix' : 'feat'}/${number}-${slug || 'issue'}`;
}

// The repository's gh runner, default branch and committed cedarloom.json, once repo is a plain name and the clone's origin.
function repository(repo: string, clone: string) {
  const origin = repoOf(hookFreeGit(clone)('remote', 'get-url', 'origin').trim());
  if (!REPO_NAME.test(repo) || repo.toLowerCase() !== origin.toLowerCase()) throw new Error(`the repository ${escaped(repo)} is not the clone's origin ${origin}`);
  const gh = (...args: string[]) => sh(clone, program('gh'), args);
  const [owner = '', name = ''] = repo.split('/');
  const found = (JSON.parse(gh('api', 'graphql', '-f', `query=${CONFIG}`, '-f', `owner=${owner}`, '-f', `name=${name}`)) as { data: { repository: { nameWithOwner: string; defaultBranchRef: { name: string } | null; object: { text?: string | null; isTruncated?: boolean } | null } } }).data.repository;
  // GitHub answers for a renamed or moved repository under its new name, whose config and trust this read does not decide.
  if (found.nameWithOwner.toLowerCase() !== repo.toLowerCase()) throw new Error(`${repo} is now ${escaped(found.nameWithOwner)}: point the clone's origin there`);
  const base = found.defaultBranchRef?.name;
  if (base === undefined || !BRANCH.test(base)) throw new Error(`${repo} has no default branch with a plain name`);
  // As the watcher reads it (cedarloom.mts repoConfig): no blob, such as a folder, is no file; a blob that is not text is refused.
  const blob = found.object;
  if (!blob || !('text' in blob)) return { gh, base, committed: undefined };
  if (typeof blob.text !== 'string' || blob.isTruncated) throw new Error(`cedarloom.json on ${base} cannot be read as text`);
  return { gh, base, committed: blob.text };
}

function readIssue(repo: string, number: number, clone: string) {
  const { gh, base, committed } = repository(repo, clone);
  const config = execFileSync(process.execPath, [LOADER, ...(committed === undefined ? [] : ['--repository', '-']), '--repo', repo, '--json'], { input: committed ?? '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
  const trusted = trusts({ trustedAuthors: (JSON.parse(config) as { trustedAuthors: string[] }).trustedAuthors }, writers(repo, (cmd, args) => sh(clone, program(cmd), args)));

  const issue = JSON.parse(gh('api', `repos/${repo}/issues/${number}`)) as Issue;
  if (issue.pull_request !== undefined) throw new Error(`#${number} of ${repo} is a pull request`);
  // A transferred issue redirects to its new repository, whose trust this read does not decide.
  if (issue.number !== number || !issue.repository_url.toLowerCase().endsWith(`/repos/${repo.toLowerCase()}`)) throw new Error(`#${number} is no longer an issue of ${repo}`);
  const author = issue.user?.login ?? null;
  if (issue.state !== 'open') return { number, state: issue.state, author, reason: 'issue-closed' as const };
  if (!trusted(issue)) return { number, state: issue.state, author, reason: 'untrusted-issue' as const };

  const comments = gh('api', '--paginate', `repos/${repo}/issues/${number}/comments`, '--jq', '.[]').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Item);
  const kept = comments.filter(trusted).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const entry = (kind: Entry['kind'], i: Item): Entry => ({ kind, author: i.user?.login ?? null, at: i.created_at, url: i.html_url, agent: byAgent(i.body), text: i.body ?? '' });
  const labels = issue.labels.map((l) => l.name);
  return {
    number, title: issue.title, state: issue.state, author, labels, base, branch: branchOf(number, issue.title, labels),
    thread: [entry('body', issue), ...kept.map((c) => entry('comment', c))], left: comments.length - kept.length, reason: null,
  };
}

// A closed or untrusted issue refuses the job, with the value's reason.
async function step(folder: string): Promise<Outcome> {
  const job = readJob(folder);
  const value = await retried(() => readIssue(job.repo, job.issue, job.clone));
  if (value.reason !== null) return { kind: 'refused', reason: value.reason };
  writeJson(folder, 'issue.json', value);
  return { kind: 'done' };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' } } });
  const [repo, n] = positionals;
  if (!values.json && positionals.length === 1 && repo !== undefined) {
    console.log(JSON.stringify(await step(resolve(repo))));
    return;
  }
  if (positionals.length > 2 || !values.json || repo === undefined || (n !== undefined && !/^[1-9][0-9]{0,9}$/.test(n))) throw new Error(USAGE);
  console.log(JSON.stringify(n === undefined ? { repo, base: repository(repo, process.cwd()).base } : readIssue(repo, Number(n), process.cwd()), null, 2));
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { await main(); } catch (e) {
    // A failed gh, git or loader call names its cause on stderr; text from a server reaches the terminal escaped.
    console.error(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n').map((line) => escaped(line)).join('\n'));
    process.exitCode = 1;
  }
}
