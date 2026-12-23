import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "@cedarloom/config/config";
import { hookFreeGit } from "@cedarloom/shared/git";
import { help } from "@cedarloom/shared/help";
import { REPO_NAME } from "@cedarloom/contracts/names";
import { hosted, standalone } from "@cedarloom/providers/registry";
const ISSUE = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d*)$`);
const KEY = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})-([1-9]\d{0,9})$/;
function trackerFor(name) {
  const { issueMap } = resolveConfig({ project: null });
  const key = Object.keys(issueMap).find((k) => k.toLowerCase() === name.toLowerCase());
  const entry = key === void 0 ? void 0 : issueMap[key];
  const providers = entry ? { ...resolveConfig({ project: null, repo: entry.repo }).providers, issues: entry.issues } : resolveConfig({ project: null, repo: name }).providers;
  return hosted(providers, standalone()).issues;
}
function staleReason(repo, n, own, ref = `${repo}#${n}`) {
  const issue = trackerFor(repo).closing(repo, n);
  if (!issue) return void 0;
  if (issue.state !== "OPEN") return `${ref} is closed`;
  const pr = issue.closedBy.find((p) => p.state !== "CLOSED" && !p.isCrossRepository && (p.headRefName !== "" || p.headRefOid !== "") && !own(p));
  return pr ? `${ref} is closed by the ${pr.state.toLowerCase()} pull request #${pr.number} of the branch ${pr.headRefName}` : null;
}
function main() {
  const arg = process.argv[2] ?? "", match = ISSUE.exec(arg) ?? KEY.exec(arg);
  if (!match || process.argv.length !== 3) {
    console.error("usage: node stale.mjs <owner/repo#n | KEY-n>");
    return 2;
  }
  const [, repo = "", n = ""] = match;
  const git = hookFreeGit(process.cwd(), void 0, 12e4, { GIT_LITERAL_PATHSPECS: "1" });
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  const before = (oid) => {
    try {
      git("merge-base", "--is-ancestor", oid, "HEAD");
      return true;
    } catch {
      return false;
    }
  };
  const reason = staleReason(repo, Number(n), (pr) => pr.headRefName === branch || before(pr.headRefOid), arg);
  if (reason === void 0) {
    console.error(`${arg}: no such issue`);
    return 2;
  }
  if (reason) {
    console.log(reason);
    return 1;
  }
  git("fetch", "--quiet", "origin", "HEAD");
  const base = git("merge-base", "HEAD", "FETCH_HEAD").trim();
  const files = [...git("diff", "--name-only", "-z", "--no-renames", base).split("\0"), ...git("ls-files", "-z", "--others", "--exclude-standard").split("\0")].filter(Boolean);
  if (files.length) process.stdout.write(git("log", "--oneline", "--no-decorate", `${base}..FETCH_HEAD`, "--", ...files));
  return 0;
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(String(e.stderr || e.message).trim());
    process.exitCode = 2;
  }
}
