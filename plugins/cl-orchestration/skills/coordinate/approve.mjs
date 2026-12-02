// Usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> <findings file> [--part], or with --earlier in place of the findings file. The project bot's review on GitHub of the range <base>..<head> a review subagent read in <clone>, the bot's scratch clone (bot-reviewer.md, Approval): one review pinned to <head> by commit_id, under the bot's own gh login, whose body lists the findings still open. merge.mjs merges only a reviewed head whose latest review by the policy's review.reviewer login is an approval, and a review of the whole range records a reviewed head that a later re-review may take as its base. gh and git run as child processes, as for delete-branch.mjs.
// It posts only when <base> is an ancestor of <head> and the commit of the newest review of the whole range by this gh login on the pull request (a re-review), or, where that review does not exist or its commit is no ancestor of <head> (history rewritten), the merge base of <head> with the default branch in <clone> (a full review): the range comes from the project bot's prompt, so a base nobody reviewed would approve code nobody read, and an older base would drop the findings a newer review listed. It posts nothing when another account edited a review it reads.
// The earlier findings are those that this login's newest review of the whole range lists, with those of its part reviews since or of that review's head, never the prompt's: --earlier prints them, one per line, and posts nothing. The findings file is JSON, { "findings": [{ "severity": "Blocking" | "Important", "file", "line", "summary" }], "fixed": [<earlier finding line>] }: the run's own Blocking and Important findings, and each earlier finding it found fixed, as --earlier printed it. The review approves only when no finding is open, its own or an earlier one, and --part (a run over a part of the range) never approves; on a pull request this login opened, the approval is a comment with the same body.
// Prints the review's URL and exits 0; exit 1 when it refused the base or gh or git failed, 2 for a bad argument or findings file.
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { gitProgram } from '../../hooks/git-program.mts';
import { REPO } from './approval.mjs';
import { escaped, isMain, sh } from './policy.mjs';

const COMMIT = /^[0-9a-f]{40}$/;
const PART = 'CedarLoom review: part at ';
// The approval verdict, followed by the reviewed head: merge.mjs reads it from a comment where GitHub allows no approval (review.soloOwner).
export const APPROVED = 'CedarLoom review: approved at ';
const SEVERITIES = new Set(['Blocking', 'Important']);
const oneLine = (s) => typeof s === 'string' && s.trim() !== '' && !/[\r\n]/.test(s);

// The findings file's content as { findings, fixed }, each finding as its line; throws on any other shape.
export function findingsOf(text) {
  const { findings, fixed } = JSON.parse(text);
  if (!Array.isArray(findings) || !Array.isArray(fixed) || !fixed.every(oneLine)) throw new Error('the findings file needs the arrays findings and fixed, fixed of single lines');
  return {
    findings: findings.map((f) => {
      if (!SEVERITIES.has(f?.severity) || !oneLine(f.file) || !Number.isInteger(f.line) || f.line < 1 || !oneLine(f.summary)) throw new Error('each finding needs severity Blocking or Important, a file, a line number and a one-line summary');
      return `${f.severity} ${f.file}:${f.line} ${f.summary}`;
    }),
    fixed,
  };
}

// The submitted reviews of a pull request, a pending one left out. GraphQL, unlike REST, shows an edit of a review's body (lastEditedAt, https://docs.github.com/en/graphql/reference/pulls).
const QUERY = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviews(first: 100, after: $endCursor, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { pageInfo { hasNextPage endCursor } nodes { author { __typename login } commit { oid } body submittedAt lastEditedAt url } } } } }';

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

// { earlier } when <base>..<head> may be posted as reviewed, with the findings still open by this login's reviews on GitHub, else { refused } with the reason. gh(...args) and git(...args) give stdout or throw, git with the exit code as status.
export function earlier({ gh, git, repo, n, base, head }) {
  if (!ancestor(git, base, head)) return { refused: `the base ${base} is not an ancestor of the head ${head}` };
  // The login gh posts under, not an argument: only this login's own reviews vouch for the base and its findings. GraphQL gives a bot's login without the [bot] suffix that REST carries.
  const login = gh('api', 'user', '--jq', '.login').trim();
  const [owner, name] = repo.split('/');
  const own = JSON.parse(gh('api', 'graphql', '--paginate', '--slurp', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${n}`))
    .flatMap((page) => page.data.repository.pullRequest.reviews.nodes)
    .filter((r) => r.author && (r.author.__typename === 'Bot' ? `${r.author.login}[bot]` : r.author.login) === login)
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  // Each review of the whole range lists every finding still open, so the newest one holds them all, plus those of the parts since or of its head: a part read only some of the range, so it vouches for no base, but its findings count.
  const whole = own.findLast((r) => !r.body.startsWith(PART));
  const used = own.filter((r) => r === whole || (r.body.startsWith(PART) && (!whole || r.submittedAt >= whole.submittedAt || r.commit?.oid === whole.commit?.oid)));
  // This login never edits a review, so an edit is another account's, which could have dropped a finding or made a part look whole; skipping the review would drop its findings too.
  const edited = used.find((r) => r.lastEditedAt !== null);
  if (edited) return { refused: `the review ${edited.url} by ${login} was edited at ${edited.lastEditedAt}` };
  const branch = JSON.parse(gh('repo', 'view', repo, '--json', 'defaultBranchRef')).defaultBranchRef.name;
  // The merge base, a full review, only where that review does not exist or its commit is no ancestor of the head; its findings count all the same.
  const reviewed = whole?.commit && ancestor(git, whole.commit.oid, head) ? whole.commit.oid : null;
  const from = reviewed ?? git('merge-base', `refs/remotes/origin/${branch}`, head).trim();
  if (base !== from) return { refused: reviewed ? `the base ${base} is not ${reviewed}, the head of the newest review of the whole range by ${login}` : `the base ${base} is not the merge base ${from} with ${branch}, as ${whole ? `the newest review of the whole range by ${login} is of no ancestor of the head` : `no review of the whole range by ${login} exists`}` };
  return { login, earlier: [...new Set(used.flatMap((r) => r.body.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))))] };
}

// Posts the review and returns { url }, or { refused } and posts nothing. findings and fixed as findingsOf gives them.
export function post({ gh, git, repo, n, base, head, findings, fixed, part }) {
  const reviewed = earlier({ gh, git, repo, n, base, head });
  if (reviewed.refused) return reviewed;
  const open = [...new Set([...reviewed.earlier.filter((f) => !fixed.includes(f)), ...findings])];
  // GitHub refuses an approval by the pull request's author (https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews): on a pull request this login opened, the verdict goes out as a comment.
  const authored = !part && !open.length && gh('api', `repos/${repo}/pulls/${n}`, '--jq', '.user.login').trim() === reviewed.login;
  const [event, title] = part ? ['COMMENT', PART] : open.length ? ['COMMENT', 'CedarLoom review: findings at '] : [authored ? 'COMMENT' : 'APPROVE', APPROVED];
  const body = [`${title}${head}`, ...(open.length ? ['', ...open.map((f) => `- ${f}`)] : [])].join('\n');
  // commit_id pins the review to the reviewed commit: without it GitHub takes the head at the time of the post, which a push may have moved (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
  return { url: gh('api', '--method', 'POST', `repos/${repo}/pulls/${n}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${body}`, '--jq', '.html_url').trim() };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const part = args.at(-1) === '--part';
  const [repo, n, base, head, clone, file, ...rest] = part ? args.slice(0, -1) : args;
  const usage = (why) => {
    console.error(escaped(why ?? 'usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> <findings file> [--part], or --earlier in place of the findings file; base and head full commit SHAs, the clone and the findings file absolute paths'));
    process.exit(2);
  };
  const reading = file === '--earlier';
  if (rest.length || (reading && part) || !REPO.test(repo ?? '') || !/^[1-9]\d*$/.test(n ?? '') || !COMMIT.test(base ?? '') || !COMMIT.test(head ?? '') || !isAbsolute(clone ?? '') || !(reading || isAbsolute(file ?? ''))) usage();
  let found;
  if (!reading) {
    try {
      found = findingsOf(readFileSync(file, 'utf8'));
    } catch (e) {
      usage(`the findings file: ${e.message.split('\n')[0]}`);
    }
  }
  try {
    const program = gitProgram();
    if (!program) throw new Error('git is in no absolute folder of PATH');
    const git = (...a) => sh(clone, program, ['--no-replace-objects', '-C', clone, ...a]);
    const gh = (...a) => sh(process.cwd(), 'gh', a);
    const result = reading ? earlier({ gh, git, repo, n, base, head }) : post({ gh, git, repo, n, base, head, ...found, part });
    if (result.refused) {
      console.error(escaped(result.refused));
      process.exit(1);
    }
    console.log(reading ? result.earlier.join('\n') : result.url);
  } catch (e) {
    console.error(escaped((e.stderr?.toString().trim() || e.message).split('\n')[0]));
    process.exit(1);
  }
}
