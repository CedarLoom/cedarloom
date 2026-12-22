// Review threads of a pull request in the repository of the current folder (gh picks it, or GH_REPO), or for list of -R.
// Usage: node threads.mts list <pr> [-R <owner/repo>]: prints the unresolved threads as a JSON array, each by its opening comment: id (the thread),
//        comment (the opening comment's id, for reply), path, line (GitHub's, may be null), outdated, author, bot, url, body, answeredBy.
// Usage: node threads.mts reply <pr> <comment id> <file>: posts the file's text as a reply in that comment's thread, ending with the agent line.
// Usage: node threads.mts resolve <thread id>...: resolves each thread.
// Exit 2 on a usage error or a reply file it cannot read; a failed gh call exits 1 with gh's message.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveProviders } from '../../../core/config.mts';
import { REPO_NAME } from '../../../core/names.mts';
import { hosted, runner } from '../../../core/registry.mts';
import type { Run } from '../../../providers/tracker/contract.mts';
import { AGENT_LINE, agentPost } from '../../../core/thread.mts';
import { help } from '../../../core/help.mts';

const wrap = (r: Run): Run => Object.assign((args: string[], input?: string) => {
  try { return r(args, input); } catch (e) {
    // The provider CLI already printed its message on the inherited stderr; one that did not run gets the error's.
    if (typeof (e as { status?: unknown }).status !== 'number') console.error((e as Error).message);
    process.exit(1);
  }
}, r.of ? { of: (tool: string) => wrap(r.of!(tool)) } : {});
const run = wrap(runner({ stderr: 'inherit' }));
const repositoryOf = () => hosted(resolveProviders({ project: process.cwd(), skipProject: true }), run).repository;
const NUMBER = /^[1-9]\d*$/;
// GitHub GraphQL node ids, GitLab discussion thread paths, Gitea/Forgejo thread ids, or Azure DevOps thread ids (no traversal).
const NODE_ID = /^[\w+/=-]+$/;
const AZURE_THREAD_ID = new RegExp(`^azure:${REPO_NAME.source.slice(1, -1)}#[1-9]\\d*:[1-9]\\d*$`);
const THREAD_ID = (id: string) => NODE_ID.test(id)
  || (/^projects\/(?:[A-Za-z0-9_.~%-]+|:fullpath)\/merge_requests\/[1-9]\d*\/discussions\/[A-Za-z0-9]+$/.test(id) && !id.includes('..') && !/%2e/i.test(id))
  || (/^(?:gitea|forgejo):[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#[1-9]\d*$/.test(id) && !id.includes('..'))
  || AZURE_THREAD_ID.test(id);

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [command, ...rest] = process.argv.slice(2);
  const [pr = '', comment = '', file = ''] = rest;
  try {
    if (command === 'list' && (rest.length === 1 || (rest.length === 3 && rest[1] === '-R' && REPO_NAME.test(rest[2]!))) && NUMBER.test(pr)) {
      console.log(JSON.stringify(repositoryOf().unresolvedThreads(rest[2] ?? null, pr), null, 2));
    } else if (command === 'reply' && rest.length === 3 && NUMBER.test(pr) && NUMBER.test(comment)) {
      let text: string;
      try { text = readFileSync(file, 'utf8').trimEnd(); } catch (e) { text = ''; console.error(`${file}: ${(e as Error).message}`); }
      // A text that already ends with the agent line keeps one.
      if (text.endsWith(AGENT_LINE)) text = text.slice(0, -AGENT_LINE.length);
      if (!text.trim()) { console.error(`${file}: no text to post`); process.exitCode = 2; }
      else console.log(repositoryOf().replyInThread(null, pr, comment, agentPost(text)));
    } else if (command === 'resolve' && rest.length && rest.every(THREAD_ID)) {
      const repository = repositoryOf();
      for (const id of rest) repository.resolveThread(id);
    } else {
      console.error('usage: node threads.mts list <pr> [-R <owner/repo>] | reply <pr> <comment id> <file> | resolve <thread id>...');
      process.exitCode = 2;
    }
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
