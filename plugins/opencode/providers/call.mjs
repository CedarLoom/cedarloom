#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { help } from "../core/help.mjs";
const OPERATIONS = {
  repository: {
    reads: ["login", "viewerPermission", "rulesets", "ownerRepositories", "openPullRequests", "defaultBranch", "pullRequest", "pullRequests", "pullRequestChecks", "pullRequestFiles", "commitVerifications", "unresolvedThreads", "branchRules", "runHeadRepository", "closingIssues"],
    writes: ["mergePullRequest", "disableAutoMerge", "commentPullRequest"]
  },
  issues: {
    reads: ["view", "read", "list", "comments", "labelNames", "blocking", "questionRead", "login"],
    writes: ["addLabel", "removeLabel", "create", "comment"]
  }
};
const isCall = (c) => typeof c === "object" && c !== null && "repo" in c && (c.repo === null || typeof c.repo === "string") && "args" in c && Array.isArray(c.args);
async function answer(capability, operation, calls) {
  const [{ resolveConfig }, { hosted, runner }] = await Promise.all([import("../core/config.mjs"), import("../core/registry.mjs")]);
  const names = /* @__PURE__ */ new Map();
  const run = runner();
  return calls.map(({ repo, args }) => {
    try {
      const key = (repo ?? "").toLowerCase();
      let picked = names.get(key);
      if (!picked) {
        const cfg = repo && !repo.includes("/") ? resolveConfig({ project: null }) : resolveConfig({ project: null, ...repo ? { repo } : {} });
        const tracker = repo ? Object.entries(cfg.issueMap).find(([k]) => k.toLowerCase() === key)?.[1] : void 0;
        names.set(key, picked = tracker ? { ...cfg.providers, issues: tracker.issues } : cfg.providers);
      }
      const provider = hosted(picked, run)[capability];
      return { value: provider[operation](...args) ?? null };
    } catch (e) {
      return { error: String(e.stderr || e.message).trim().split("\n")[0] ?? "" };
    }
  });
}
async function main(argv) {
  const [capability, operation, ...rest] = argv;
  const known = capability === "repository" || capability === "issues" ? OPERATIONS[capability] : void 0;
  if (!known || rest.length || ![...known.reads, ...known.writes].includes(operation ?? "")) {
    console.error("usage: node call.mjs <repository|issues> <operation> < calls.json");
    return 2;
  }
  let calls;
  try {
    calls = JSON.parse(readFileSync(0, "utf8"));
  } catch {
  }
  if (!Array.isArray(calls) || !calls.every(isCall)) {
    console.error('call.mjs: stdin is not a JSON list of calls, each { "repo": <repository or null>, "args": [...] }');
    return 2;
  }
  process.stdout.write(`${JSON.stringify(await answer(capability, operation, calls))}
`);
  return 0;
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) process.exitCode = await main(process.argv.slice(2));
export {
  OPERATIONS
};
