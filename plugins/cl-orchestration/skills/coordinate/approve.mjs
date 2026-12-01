// Usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> [--findings]. The reviewer bot's review on GitHub of the range <base>..<head> it reviewed in <clone>, its own scratch clone (bot-reviewer.md, step 6): one review pinned to <head> by commit_id, under the bot's own gh login, with event APPROVE, or COMMENT with --findings. merge.mjs merges only a reviewed head that an approval by the policy's review.reviewer login names, and a COMMENT records a reviewed head that a later re-review may take as its base. gh and git run as child processes, as for delete-branch.mjs.
// It posts only when <base> is an ancestor of <head> and either the merge base of <head> with the default branch in <clone> (a first review) or the commit of an earlier review by this gh login on the pull request (a re-review): the range comes from the project bot's prompt, so a base nobody reviewed would approve code nobody read.
// Prints the review's URL and exits 0; exit 1 when it refused the base or gh or git failed, 2 for a bad argument.
import { isAbsolute } from 'node:path';
import { gitProgram } from '../../hooks/git-program.mjs';
import { REPO } from './approval.mjs';
import { escaped, isMain, sh } from './policy.mjs';

const COMMIT = /^[0-9a-f]{40}$/;

// null when <base>..<head> may be posted as reviewed, else the reason. gh(...args) and git(...args) give stdout or throw, git with the exit code as status.
export function refusal({ gh, git, repo, n, base, head }) {
  try {
    git('merge-base', '--is-ancestor', base, head);
  } catch (e) {
    if (e.status === 1) return `the base ${base} is not an ancestor of the head ${head}`;
    throw e;
  }
  const branch = JSON.parse(gh('repo', 'view', repo, '--json', 'defaultBranchRef')).defaultBranchRef.name;
  if (git('merge-base', `refs/remotes/origin/${branch}`, head).trim() === base) return null;
  // The login gh posts under, not an argument: only this login's own earlier review vouches for the base.
  const login = gh('api', 'user', '--jq', '.login').trim();
  const reviewed = gh('api', `repos/${repo}/pulls/${n}/reviews?per_page=100`, '--paginate', '--jq', '.[] | {login: .user.login, commit: .commit_id}')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .some((r) => r.login === login && r.commit === base);
  return reviewed ? null : `the base ${base} is neither the merge base with ${branch} nor a head that a review by ${login} names`;
}

// Posts the review and returns { url }, or { refused } and posts nothing.
export function post({ gh, git, repo, n, base, head, findings }) {
  const refused = refusal({ gh, git, repo, n, base, head });
  if (refused) return { refused };
  const [event, body] = findings ? ['COMMENT', `CedarLoom review: findings at ${head}`] : ['APPROVE', `CedarLoom review: approved at ${head}`];
  // commit_id pins the review to the reviewed commit: without it GitHub takes the head at the time of the post, which a push may have moved (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
  return { url: gh('api', '--method', 'POST', `repos/${repo}/pulls/${n}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${body}`, '--jq', '.html_url').trim() };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const findings = args.at(-1) === '--findings';
  const [repo, n, base, head, clone, ...rest] = findings ? args.slice(0, -1) : args;
  if (rest.length || !REPO.test(repo ?? '') || !/^[1-9]\d*$/.test(n ?? '') || !COMMIT.test(base ?? '') || !COMMIT.test(head ?? '') || !isAbsolute(clone ?? '')) {
    console.error('usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> [--findings], base and head full commit SHAs, the clone an absolute path');
    process.exit(2);
  }
  try {
    const program = gitProgram();
    if (!program) throw new Error('git is in no absolute folder of PATH');
    const git = (...a) => sh(clone, program, ['--no-replace-objects', '-C', clone, ...a]);
    const result = post({ gh: (...a) => sh(process.cwd(), 'gh', a), git, repo, n, base, head, findings });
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
