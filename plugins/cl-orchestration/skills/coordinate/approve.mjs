// Usage: node approve.mjs <owner/repo> <number> <head> <clone> <result file>. The project bot's approval on GitHub of <head>, from the review record that the review loop of a build or fix chat wrote into its report, <result file> (Approval in review.md): one review pinned to <head> by commit_id, under the bot's own gh login, with git read in <clone>, its scratch clone. merge.mjs merges only a reviewed head whose latest review by the policy's review.reviewer login is this approval.
// The record is the last line `Review record: <JSON>` of the file whose branch is the pull request's: { branch, base, risk, level, security, passes: [{ head or tree, blocking, important, minor }], settled: [<thread id>] }. It posts only when the pull request's head is <head>; the record holds 1 to MAX_PASSES passes, each head an ancestor of <head>, the last at <head> (or at its tree) with no Blocking and no Important finding; the risk is not critical, as a critical head gets a re-check and lands only at the owner's Orca yes (merge.mjs); and the base is an ancestor of <head> that is either the merge base with the default branch or the commit of this login's newest approval that is an ancestor of <head>, so no approval covers code no approved review read. It posts nothing when another account edited an approval of this login.
// The record and its risk class are the chat's own claim, and any session holding this login can post an approval that vouches for a base: the checks stop an honest mistake (a finding left, a push after the last pass, a base nobody approved, a moved head), not a forged record, which only CI and the owner-only paths bound.
// Prints the review's URL and exits 0; exit 1 when it refused or gh or git failed, 2 for a bad argument or a review record line that is no record.
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { gitProgram } from '../../hooks/git-program.mts';
import { REPO } from './approval.mjs';
import { escaped, isMain, sh } from './policy.mjs';

const COMMIT = /^[0-9a-f]{40}$/;
// The review and, after a Blocking or Important finding, one fix and its re-review (Review loop in review.md).
const MAX_PASSES = 2;
const RECORD = 'Review record: ';
const RISKS = ['routine', 'elevated', 'critical'];
const LEVELS = ['low', 'medium', 'high', 'xhigh'];
// The approval verdict, followed by the approved head: merge.mjs reads it from a comment, where GitHub lets no login approve a pull request it opened.
export const APPROVED = 'CedarLoom review: approved at ';
const commit = (v) => typeof v === 'string' && COMMIT.test(v);
const count = (v) => Number.isInteger(v) && v >= 0;
// A pass names the commit it read (head), or, for an automatic worker that stages and never commits, the tree of the staged change (tree).
const pass = (p) => typeof p === 'object' && p !== null && (commit(p.head) ? p.tree === undefined : p.head === undefined && commit(p.tree)) && count(p.blocking) && count(p.important) && count(p.minor);

// Every review record of a report, in its order, past the `Review record: none (<why>)` lines that a batch's other issues may carry;
// throws on any other `Review record: ` line that is no record.
export function recordsOf(text) {
  return text.split(/\r?\n/).filter((line) => line.startsWith(RECORD) && !/^none \(.*\)$/.test(line.slice(RECORD.length))).map((line) => {
    let r;
    try {
      r = JSON.parse(line.slice(RECORD.length));
    } catch {
      throw new Error('a review record line holds no JSON');
    }
    if (typeof r !== 'object' || r === null || typeof r.branch !== 'string' || !r.branch || !commit(r.base) || !RISKS.includes(r.risk) || !LEVELS.includes(r.level) || typeof r.security !== 'boolean'
      || !Array.isArray(r.passes) || !r.passes.every(pass) || !Array.isArray(r.settled) || !r.settled.every((id) => typeof id === 'string' && id !== '')) {
      throw new Error('a review record needs branch, base, risk, level, security, passes and settled in the form of Review record in review.md');
    }
    return r;
  });
}

// The submitted reviews of a pull request, a pending one left out. GraphQL, unlike REST, shows an edit of a review's body (lastEditedAt, https://docs.github.com/en/graphql/reference/pulls).
const QUERY = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviews(first: 100, after: $endCursor, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { pageInfo { hasNextPage endCursor } nodes { author { __typename login } state commit { oid } body submittedAt lastEditedAt url } } } } }';

// Whether commit is an ancestor of head; a commit the clone lacks (history rewritten) is none.
function ancestor(git, commit, head) {
  try {
    git('rev-parse', '--verify', '--quiet', `${commit}^{commit}`);
    git('merge-base', '--is-ancestor', commit, head);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

// Posts the approval and returns { url }, or { refused } with the reason and posts nothing. gh(...args) and git(...args) give stdout or throw, git with the exit code as status; records as recordsOf gives them.
export function post({ gh, git, repo, n, head, records }) {
  const pr = JSON.parse(gh('api', `repos/${repo}/pulls/${n}`, '--jq', '{author: .user.login, head: .head.sha, branch: .head.ref, defaultBranch: .base.repo.default_branch}'));
  if (pr.head !== head) return { refused: `the pull request's head is ${pr.head}, not ${head}` };
  const record = records.findLast((r) => r.branch === pr.branch);
  if (!record) return { refused: `the result file holds no review record of the branch ${pr.branch}` };
  const { base, passes, risk } = record;
  if (passes.length < 1 || passes.length > MAX_PASSES) return { refused: `the record holds ${passes.length} passes, not 1 to ${MAX_PASSES}` };
  const last = passes.at(-1);
  if (last.tree === undefined && last.head !== head) return { refused: `the last pass read ${last.head}, not the head ${head}` };
  if (last.tree !== undefined) {
    // The project bot commits the staged change as it is (commit-push.mjs), so the head carries the tree the pass read.
    const tree = git('rev-parse', '--verify', `${head}^{tree}`).trim();
    if (last.tree !== tree) return { refused: `the last pass read the tree ${last.tree}, not the head's tree ${tree}` };
  }
  if (last.blocking || last.important) return { refused: `the last pass left ${last.blocking} Blocking and ${last.important} Important finding(s)` };
  const off = passes.find((p) => p.head !== undefined && !ancestor(git, p.head, head));
  if (off) return { refused: `the pass head ${off.head} is not an ancestor of the head ${head}` };
  if (risk === 'critical') return { refused: 'a critical head gets a re-check and is the owner\'s to land' };
  if (!ancestor(git, base, head)) return { refused: `the base ${base} is not an ancestor of the head ${head}` };
  // The login gh posts under, not an argument: only this login's own approvals vouch for a base. GraphQL gives a bot's login without the [bot] suffix that REST carries.
  const login = gh('api', 'user', '--jq', '.login').trim();
  const [owner, name] = repo.split('/');
  const approvals = JSON.parse(gh('api', 'graphql', '--paginate', '--slurp', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`))
    .flatMap((page) => page.data.repository.pullRequest.reviews.nodes)
    .filter((r) => r.author && (r.author.__typename === 'Bot' ? `${r.author.login}[bot]` : r.author.login) === login && (r.state === 'APPROVED' || (pr.author === login && r.state === 'COMMENTED' && r.body === `${APPROVED}${r.commit?.oid}`)))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  // This login never edits a review, so an edit is another account's, which could have turned a comment into an approval.
  const edited = approvals.find((r) => r.lastEditedAt !== null);
  if (edited) return { refused: `the approval ${edited.url} by ${login} was edited at ${edited.lastEditedAt}` };
  const approved = approvals.findLast((r) => r.commit && ancestor(git, r.commit.oid, head))?.commit.oid;
  const merged = git('merge-base', `refs/remotes/origin/${pr.defaultBranch}`, head).trim();
  if (base !== merged && base !== approved) return { refused: `the base ${base} is neither the merge base ${merged} with ${pr.defaultBranch} nor ${approved ? `${approved}, the newest head ${login} approved` : `an approved head, as ${login} approved no ancestor of the head`}` };
  // GitHub refuses an approval by the pull request's author (https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews): on a pull request this login opened, the verdict goes out as a comment.
  const event = pr.author === login ? 'COMMENT' : 'APPROVE';
  // commit_id pins the review to the approved commit: without it GitHub takes the head at the time of the post, which a push may have moved (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
  return { url: gh('api', '--method', 'POST', `repos/${repo}/pulls/${n}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${APPROVED}${head}`, '--jq', '.html_url').trim() };
}

if (isMain(import.meta.url)) {
  const [repo, n, head, clone, file, ...rest] = process.argv.slice(2);
  const usage = (why) => {
    console.error(escaped(why));
    process.exit(2);
  };
  if (rest.length || !REPO.test(repo ?? '') || !/^[1-9]\d*$/.test(n ?? '') || !commit(head) || !isAbsolute(clone ?? '') || !isAbsolute(file ?? '')) usage('usage: node approve.mjs <owner/repo> <number> <head> <clone> <result file>; the head a full commit SHA, the clone and the result file absolute paths');
  let records;
  try {
    records = recordsOf(readFileSync(file, 'utf8'));
  } catch (e) {
    usage(`the result file: ${(e.code ?? e.message).split('\n')[0]}`);
  }
  try {
    const program = gitProgram();
    if (!program) throw new Error('git is in no absolute folder of PATH');
    const git = (...a) => sh(clone, program, ['--no-replace-objects', '-C', clone, ...a]);
    const gh = (...a) => sh(process.cwd(), 'gh', a);
    const result = post({ gh, git, repo, n, head, records });
    if (result.refused) {
      console.error(escaped(result.refused));
      process.exit(1);
    }
    console.log(result.url);
  } catch (e) {
    console.error(escaped((e.stderr?.toString().trim() || e.message).split('\n')[0]));
    process.exit(1);
  }
}
