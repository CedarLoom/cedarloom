import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveProviders } from "@cedarloom/config/config";
import { REPO_NAME } from "@cedarloom/contracts/names";
import { hosted, runner } from "@cedarloom/providers/registry";
import { AGENT_LINE, agentPost } from "@cedarloom/shared/thread";
import { help } from "@cedarloom/shared/help";
const wrap = (r) => Object.assign((args, input) => {
  try {
    return r(args, input);
  } catch (e) {
    if (typeof e.status !== "number") console.error(e.message);
    process.exit(1);
  }
}, r.of ? { of: (tool) => wrap(r.of(tool)) } : {});
const run = wrap(runner({ stderr: "inherit" }));
const repositoryOf = () => hosted(resolveProviders({ project: process.cwd(), skipProject: true }), run).repository;
const NUMBER = /^[1-9]\d*$/;
const NODE_ID = /^[\w+/=-]+$/;
const AZURE_THREAD_ID = new RegExp(`^azure:${REPO_NAME.source.slice(1, -1)}#[1-9]\\d*:[1-9]\\d*$`);
const THREAD_ID = (id) => NODE_ID.test(id) || /^projects\/(?:[A-Za-z0-9_.~%-]+|:fullpath)\/merge_requests\/[1-9]\d*\/discussions\/[A-Za-z0-9]+$/.test(id) && !id.includes("..") && !/%2e/i.test(id) || /^(?:gitea|forgejo):[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#[1-9]\d*$/.test(id) && !id.includes("..") || AZURE_THREAD_ID.test(id);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [command, ...rest] = process.argv.slice(2);
  const [pr = "", comment = "", file = ""] = rest;
  try {
    if (command === "list" && (rest.length === 1 || rest.length === 3 && rest[1] === "-R" && REPO_NAME.test(rest[2])) && NUMBER.test(pr)) {
      console.log(JSON.stringify(repositoryOf().unresolvedThreads(rest[2] ?? null, pr), null, 2));
    } else if (command === "reply" && rest.length === 3 && NUMBER.test(pr) && NUMBER.test(comment)) {
      let text;
      try {
        text = readFileSync(file, "utf8").trimEnd();
      } catch (e) {
        text = "";
        console.error(`${file}: ${e.message}`);
      }
      if (text.endsWith(AGENT_LINE)) text = text.slice(0, -AGENT_LINE.length);
      if (!text.trim()) {
        console.error(`${file}: no text to post`);
        process.exitCode = 2;
      } else console.log(repositoryOf().replyInThread(null, pr, comment, agentPost(text)));
    } else if (command === "resolve" && rest.length && rest.every(THREAD_ID)) {
      const repository = repositoryOf();
      for (const id of rest) repository.resolveThread(id);
    } else {
      console.error("usage: node threads.mjs list <pr> [-R <owner/repo>] | reply <pr> <comment id> <file> | resolve <thread id>...");
      process.exitCode = 2;
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
