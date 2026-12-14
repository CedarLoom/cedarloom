// Review threads of a pull request in the repository of the current folder (gh picks it, or GH_REPO).
// Usage: node threads.mts list <pr>: prints the unresolved threads as a JSON array, each by its opening comment: id (the thread),
//        comment (the opening comment's id, for reply), path, line (GitHub's, may be null), outdated, author, bot, url, body, answeredBy.
// Usage: node threads.mts reply <pr> <comment id> <file>: posts the file's text as a reply in that comment's thread, ending with the agent line.
// Usage: node threads.mts resolve <thread id>...: resolves each thread.
// Exit 2 on a usage error or a reply file it cannot read; a failed gh call exits 1 with gh's message.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { program } from '../../providers/session/plain.mts';
import { AGENT_LINE, agentPost } from '../../watcher/thread.mjs';

export const THREADS = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { nodes { id isResolved isOutdated path line comments(first: 1) { nodes { fullDatabaseId author { __typename login } url body } } newest: comments(last: 1) { totalCount nodes { author { login } body } } } pageInfo { hasNextPage endCursor } } } } }';
// One JSON line per unresolved thread; a bot author gets its <slug>[bot] login, as trustedAuthors names it. answeredBy: the login of
// its last reply where that reply carries the agent line, else null.
export const UNRESOLVED = `.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | .comments.nodes[0] as $c | .newest as $r | {id, comment: ($c.fullDatabaseId // null), path: (.path // ""), line, outdated: .isOutdated, author: (if $c.author.__typename == "Bot" then "\\($c.author.login)[bot]" else $c.author.login end), bot: ($c.author.__typename == "Bot"), url: ($c.url // ""), body: ($c.body // ""), answeredBy: (if $r.totalCount > 1 and (($r.nodes[0].body // "") | split("\\n") | any(.[]; gsub("^\\\\s+|\\\\s+$"; "") == ${JSON.stringify(AGENT_LINE)})) then ($r.nodes[0].author.login // null) else null end)}`;
export const RESOLVE = 'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }';

const gh = (args: string[], input?: string) => {
  try { return execFileSync(program('gh'), args, { input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true }); } catch (e) {
    // gh already printed its message on the inherited stderr; a gh that did not run gets the error's.
    if (typeof (e as { status?: unknown }).status !== 'number') console.error((e as Error).message);
    process.exit(1);
  }
};
const NUMBER = /^[1-9]\d*$/;
// GraphQL node ids: the current form and the older base64 one.
const NODE_ID = /^[\w+/=-]+$/;

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  const [pr = '', comment = '', file = ''] = rest;
  if (command === 'list' && rest.length === 1 && NUMBER.test(pr)) {
    // -F fills {owner} and {repo} from the current folder's repository.
    const out = gh(['api', 'graphql', '--paginate', '-f', `query=${THREADS}`, '-F', 'owner={owner}', '-F', 'name={repo}', '-F', `n=${pr}`, '--jq', UNRESOLVED]);
    console.log(JSON.stringify(out.split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown), null, 2));
  } else if (command === 'reply' && rest.length === 3 && NUMBER.test(pr) && NUMBER.test(comment)) {
    let text: string;
    try { text = readFileSync(file, 'utf8').trimEnd(); } catch (e) { text = ''; console.error(`${file}: ${(e as Error).message}`); }
    // A text that already ends with the agent line keeps one.
    if (text.endsWith(AGENT_LINE)) text = text.slice(0, -AGENT_LINE.length);
    if (!text.trim()) { console.error(`${file}: no text to post`); process.exitCode = 2; }
    else console.log(gh(['api', '-X', 'POST', `repos/{owner}/{repo}/pulls/${pr}/comments/${comment}/replies`, '--input', '-', '--jq', '.html_url'], JSON.stringify({ body: agentPost(text) })).trim());
  } else if (command === 'resolve' && rest.length && rest.every((id) => NODE_ID.test(id))) {
    for (const id of rest) gh(['api', 'graphql', '-f', `query=${RESOLVE}`, '-f', `id=${id}`]);
  } else {
    console.error('usage: node threads.mts list <pr> | reply <pr> <comment id> <file> | resolve <thread id>...');
    process.exitCode = 2;
  }
}
