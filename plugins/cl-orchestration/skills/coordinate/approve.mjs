// Usage: node approve.mjs <owner/repo> <number> <head>. The reviewer bot's approval of an approved head (bot-reviewer.md): one GitHub review with event APPROVE, pinned to <head> by commit_id, posted under the bot's own gh login. merge.mjs merges only a reviewed head that such a review by the policy's review.reviewer login names. gh runs as a child process, as for delete-branch.mjs.
// Prints the review's URL and exits 0; exit 1 when gh failed, 2 for a bad argument.
import { REPO } from './approval.mjs';
import { escaped, isMain, sh } from './policy.mjs';

const COMMIT = /^[0-9a-f]{40}$/;

if (isMain(import.meta.url)) {
  const [repo, n, head] = process.argv.slice(2);
  if (process.argv.length !== 5 || !REPO.test(repo) || !/^[1-9]\d*$/.test(n) || !COMMIT.test(head)) {
    console.error('usage: node approve.mjs <owner/repo> <number> <head>, the head a full commit SHA');
    process.exit(2);
  }
  try {
    // commit_id pins the review to the reviewed commit: without it GitHub takes the head at the time of the post, which a push may have moved (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
    console.log(sh(process.cwd(), 'gh', ['api', '--method', 'POST', `repos/${repo}/pulls/${n}/reviews`, '-f', `commit_id=${head}`, '-f', 'event=APPROVE', '-f', `body=CedarLoom review: approved at ${head}`, '--jq', '.html_url']).trim());
  } catch (e) {
    console.error(escaped((e.stderr?.toString().trim() || e.message).split('\n')[0]));
    process.exit(1);
  }
}
