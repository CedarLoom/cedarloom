// Usage: node thread.mjs <project path> <issue number> <file>. Writes the issue's trusted thread to <file>: its title, body and the comments whose author trusts (below) accepts, oldest first, from the project's repository, then the count of the comments left out, never their text. A body or comment with the agent line is headed as agent text. It prints "sha256 <hex>", the hash of the title, body and trusted comments, which a pick run that declines the issue records (bot-pick.md).
// node thread.mjs <project path> --pull <pull request number> <file> writes the pull request's unresolved review threads the same way: a thread only when its first comment's author is trusted, in it only trusted comments, then the counts left out.
// <file> lies in .cedarloom/runs/ of the working directory (the run folder); any other path, or one through a link, exits 2, and a link planted at <file> after that check fails the write, exit 1.
// The coordinator pastes these files into the spec, the reviewer's brief and the follow-up: workers and reviewers never read comments themselves.
import { createHash } from 'node:crypto';
import { constants, lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { errorLine, escaped, isMain, read, sh } from './policy.mjs';

// Each body line quoted and without control or format characters, so no text, even quoted from someone else, reads as a block of the spec it is pasted into. A tab becomes spaces, so indented code keeps its indent.
// The run folder comes from a command line: one that is a link, or resolves outside .cedarloom/runs of the working directory, is refused, as approval.mjs refuses a file there.
export function runFolder(path) {
  try {
    const cwd = realpathSync('.'), runs = join(cwd, '.cedarloom', 'runs');
    const full = resolve(cwd, path), real = realpathSync(full);
    // A link anywhere on the path, above or below the working directory, makes the real path differ.
    if (real !== full || (real !== runs && !real.startsWith(runs + sep))) return null;
    return lstatSync(real).isDirectory() ? real : null;
  } catch { return null; }
}

// The last line of every comment a bot or worker posts and of every issue body an agent writes: they post under the owner's gh login, so only this line tells their text from the owner's words.
export const AGENT_LINE = '<!-- cedarloom: agent -->';
export const agentPost = (text) => `${text.trimEnd()}\n\n${AGENT_LINE}`;
// A line anywhere counts, so text that moves the line up still reads as agent text.
export const byAgent = (body) => (body ?? '').split(/\r?\n/).some((line) => line.trim() === AGENT_LINE);

// MEMBER is any member of the owning organization and COLLABORATOR any invited collaborator: either may have only the Read role, so each counts only with write access.
const ASSOCIATED = ['MEMBER', 'COLLABORATOR'];

// writes(login): true when the login has write access to repo, as the REST API's legacy permission (maintain reads as write). exec(cmd, args) gives stdout or throws; a failed lookup throws, so nobody counts on a guess.
export const writers = (repo, exec) => {
  const known = new Map();
  return (login) => {
    if (typeof login !== 'string' || !/^[A-Za-z0-9_-]+$/.test(login)) return false;
    if (!known.has(login)) known.set(login, ['admin', 'write'].includes(JSON.parse(exec('gh', ['api', `repos/${repo}/collaborators/${login}/permission`])).permission));
    return known.get(login);
  };
};

// The trust decision for an issue or a comment of the REST API: its author is the repository owner, a trustedAuthors login, or a member or collaborator with write access.
export const trusts = (policy, writes) => {
  const trusted = new Set(policy.trustedAuthors ?? []);
  return (i) => i.author_association === 'OWNER' || trusted.has(i.user?.login) || (ASSOCIATED.includes(i.author_association) && writes(i.user?.login));
};

// Whether the author of an issue that gh issue list printed may ask a question: a trustedAuthors login or one with write access. gh prints an App as app/<slug>, which trustedAuthors names as <slug>[bot].
export const asks = (policy, writes) => (i) => {
  const login = i.author?.login?.replace(/^app\/(.+)$/, '$1[bot]');
  return (policy.trustedAuthors ?? []).includes(login) || writes(login);
};

// The hash an approved card pins: sha256 over its title, a line break and its body, as gh and the REST API print them (an empty body as none). A title is one line, so no other title and body give the same text.
export const cardHash = (title, body) => createHash('sha256').update(`${title}\n${body ?? ''}`).digest('hex');
// The comment approval.mjs apply --card posts, the newest of which cardHolds compares with the card's text at pickup.
const CARD = /^Approved card: sha256 ([0-9a-f]{64})$/;

// Whether issue still holds the text its approval pinned (approval.mjs apply --card): true unless the newest comment "Approved card: sha256 <hex>" of a trusted author names another hash than its title and body give now. Only trusted comments count, so no other commenter holds a card back.
export function cardHolds(issue, comments, trusted) {
  const pinned = comments.filter((c) => typeof c.body === 'string' && CARD.test(c.body.trim()) && trusted(c))
    .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)).at(-1);
  return !pinned || CARD.exec(pinned.body.trim())[1] === cardHash(issue.title, issue.body);
}

// { issue, comments, kept, hash } of issue number of repo: kept are the comments trusted(comment) accepts, and hash the sha256 of the title, body and kept comments' text, so an untrusted comment never changes it. An issue that is a pull request, has an untrusted author or a card edited since its approval throws. run(cmd, args) gives stdout or throws.
export function trustedIssue(repo, number, trusted, run) {
  const issue = JSON.parse(run('gh', ['api', `repos/${repo}/issues/${number}`]));
  // The title and body are the issue author's: an untrusted author leaves nothing to start from.
  if (issue.pull_request) throw new Error(`${repo}#${number} is a pull request`);
  if (!trusted(issue)) throw new Error(`${repo}#${number} is not by a trusted author`);
  const comments = JSON.parse(run('gh', ['api', '--paginate', '--slurp', `repos/${repo}/issues/${number}/comments?per_page=100`])).flat();
  // The text read is the one approved: a card edited since its approval hands the worker nothing (approval.mjs apply --card).
  if (!cardHolds(issue, comments, trusted)) throw new Error(`${repo}#${number} is a card whose title and body are not the text its Approved card comment pins: it waits for a new OK`);
  const kept = comments.filter(trusted);
  const hash = createHash('sha256').update(JSON.stringify([issue.title, issue.body ?? '', ...kept.map((c) => c.body ?? '')])).digest('hex');
  return { issue, comments, kept, hash };
}

const quoted = (text) => (text ?? '').split(/\r?\n/).map((line) => `> ${escaped(line.replaceAll('\t', '    '))}`).join('\n');
const entry = (item, level = '##') => `${level} ${byAgent(item.body) ? 'Agent text, ' : ''}${item.user.login}, ${item.created_at}, ${item.html_url}\n\n${quoted(item.body)}\n`;

// { repo, trusted }. run(dir, cmd, args) gives stdout or throws; a failed lookup throws, so nothing is written on a guess.
function setup(dir, number, run, env) {
  if (!/^[1-9]\d*$/.test(number)) throw new Error('the number is not a positive integer');
  // The repository the policy was read from: a second look at origin could name another one.
  const { policy, errors, repo } = read(dir, run, env);
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  return { repo, trusted: trusts(policy, writers(repo, (cmd, args) => run(dir, cmd, args))) };
}

// { text, hash }: the thread file's text and the hash of its trusted text (trustedIssue).
function issueThread(dir, number, run, env) {
  const { repo, trusted } = setup(dir, number, run, env);
  const { issue, comments, kept, hash } = trustedIssue(repo, number, trusted, (cmd, args) => run(dir, cmd, args));
  return { text: [`# ${repo}#${number}: ${escaped(issue.title)}\n`, entry(issue), ...kept.map((c) => entry(c)), `Untrusted comments left out: ${comments.length - kept.length}.\n`].join('\n'), hash };
}

export const thread = (dir, number, run = sh, env = process.env) => issueThread(dir, number, run, env).text;

const QUERY = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { id isResolved path line comments(first: 100) { totalCount nodes { author { __typename login } authorAssociation body createdAt url } } } } } } }';

// A GraphQL comment in the REST shape trusts() reads: GraphQL gives a bot's login without the [bot] suffix that REST and trustedAuthors carry.
export const rest = (c) => ({ user: { login: c.author && (c.author.__typename === 'Bot' ? `${c.author.login}[bot]` : c.author.login) }, author_association: c.authorAssociation, body: c.body, created_at: c.createdAt, html_url: c.url });

// gh exits 1 on a GraphQL error and leaves the answer on stdout: a NOT_FOUND at the pull request means the number names none.
function noPull(stdout) {
  let pages;
  try { pages = JSON.parse(stdout); } catch { return false; }
  return Array.isArray(pages) && pages.some((page) => page?.errors?.some((e) => e.type === 'NOT_FOUND' && e.path?.join('.') === 'repository.pullRequest'));
}

// The pull request's unresolved review threads, whoever opened them.
export function unresolvedThreads(dir, repo, number, run = sh) {
  const [owner, name] = repo.split('/');
  let out;
  try {
    out = run(dir, 'gh', ['api', 'graphql', '--paginate', '--slurp', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${number}`]);
  } catch (e) {
    if (noPull(e.stdout)) throw new Error(`${repo}#${number} is no pull request`);
    throw e;
  }
  return JSON.parse(out).flatMap((page) => page.data.repository.pullRequest.reviewThreads.nodes).filter((t) => !t.isResolved);
}

export function reviewThreads(dir, number, run = sh, env = process.env) {
  const { repo, trusted } = setup(dir, number, run, env);
  let threadsOut = 0, commentsOut = 0;
  const kept = [];
  for (const t of unresolvedThreads(dir, repo, number, run)) {
    const comments = t.comments.nodes.map(rest);
    if (!comments.length || !trusted(comments[0])) { threadsOut++; continue; }
    // A comment past the first 100 of a trusted thread is never read: such a thread gives no file rather than one that looks whole. An untrusted thread is left out whatever its length, so its author cannot stop the pull.
    if (t.comments.totalCount > t.comments.nodes.length) throw new Error(`review thread ${t.id} has more comments than one page holds`);
    const mine = comments.filter(trusted);
    commentsOut += comments.length - mine.length;
    kept.push(`## Thread ${t.id}, ${escaped(t.path)}, line ${t.line ?? 'none'}\n\n${mine.map((c) => entry(c, '###')).join('\n')}`);
  }
  return [`# ${repo}#${number}: unresolved review threads\n`, ...kept, `Untrusted threads left out: ${threadsOut}. Untrusted comments left out: ${commentsOut}.\n`].join('\n');
}

if (isMain(import.meta.url)) {
  const usage = 'usage: node thread.mjs <project path> [--pull] <number> <file>';
  let values, positionals, file;
  try {
    ({ values, positionals } = parseArgs({ args: process.argv.slice(2), options: { pull: { type: 'boolean' } }, allowPositionals: true }));
    if (positionals.length !== 3) throw new Error(usage);
    // The file comes from a session's command line: it is written only in a run folder runFolder accepts, never through .. or a link, as approval.mjs reads one.
    const named = resolve(positionals[2]), folder = runFolder(dirname(named));
    file = folder && join(folder, basename(named));
    if (folder !== dirname(named) || lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`refused: ${positionals[2]} is no file in .cedarloom/runs/ of the working directory`);
  } catch (e) {
    console.error(escaped(e.message.split('\n')[0]));
    process.exit(2);
  }
  const [dir, number] = positionals;
  // A link planted at the file after the check above is not followed.
  const flag = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;
  try {
    if (values.pull) writeFileSync(file, reviewThreads(dir, number), { flag });
    else {
      const { text, hash } = issueThread(dir, number, sh, process.env);
      writeFileSync(file, text, { flag });
      console.log(`sha256 ${hash}`);
    }
  } catch (e) {
    console.error(escaped(e.message.split('\n')[0]));
    process.exit(1);
  }
}
