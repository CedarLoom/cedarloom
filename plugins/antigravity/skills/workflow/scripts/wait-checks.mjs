// Waits for the checks of a pull request's head, in the repository of -R, else of GH_REPO, else of the current folder's origin.
// Usage: node wait-checks.mjs <pr> [-R <owner/repo>]
// Reads the checks every 30 seconds, as `gh pr checks --watch --interval 30` does, and prints nothing until every check has ended.
// Then prints one line per failed or cancelled check: its workflow and name, and its Actions run id, else its link.
// Exit 0 once every check has ended, none failed and each check the base branch requires passed, or, where it requires none, at least one
// passed. A required check that ended skipped or neutral passed, as the host counts it, but only where it is no draft and no workflow run of
// the head is left to end, at two reads of it in a row; any other skipped check is none that passed. 1 when one failed or was cancelled. 2 on a usage
// error, a failed gh or git call, or when the checks gave neither for 4 minutes after the last check and workflow run of the head ended, or, with
// none, after the start, naming what is missing.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveProviders } from "@cedarloom/config/config";
import { REPO_NAME } from "@cedarloom/contracts/names";
import { hosted, hostProgram, runner } from "@cedarloom/providers/registry";
import { PLAN_WITHOUT_RULES } from "@cedarloom/contracts/tracker-rules";
import { escaped } from "@cedarloom/shared/child";
import { help } from "@cedarloom/shared/help";
const USAGE = "usage: node wait-checks.mjs <pr> [-R <owner/repo>]";
const INTERVAL = 3e4;
const MAX_READS = 8;
const NUMBER = /^[1-9]\d*$/;
const UNFAILED = /* @__PURE__ */ new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);
class Failed extends Error {
}
function read(repository, pr, repo) {
  try {
    return repository.pullRequestChecks(pr, repo);
  } catch (e) {
    throw new Failed(e.message);
  }
}
const passed = (checks, name) => checks.some((c) => c.conclusion === "SUCCESS" && (name === void 0 || c.name === name));
const ended = (checks, name) => checks.some((c) => c.name === name && UNFAILED.has(c.conclusion ?? ""));
const succeeded = (checks, required, settled) => checks.every((c) => UNFAILED.has(c.conclusion ?? "")) && (required.length ? required.every((name) => passed(checks, name) || settled && ended(checks, name)) : passed(checks));
function repoHere(repository) {
  const named = process.env["GH_REPO"]?.replace(/^github\.com\//i, "");
  let origin = "";
  try {
    origin = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
  }
  const repo = named || repository.parseRepository(origin);
  if (!repo || !REPO_NAME.test(repo)) throw new Failed("the repository is not known: name it with -R <owner/repo>");
  return repo;
}
function requiredOf(repository, pr, repo) {
  try {
    return repository.branchRules(repo, repository.pullRequest(repo, Number(pr)).baseRefName).requiredChecks;
  } catch (e) {
    const why = `${e.message}
${String(e.stderr ?? "")}`;
    if (PLAN_WITHOUT_RULES.test(why)) return [];
    throw new Failed(`the checks pull request ${pr} needs were not read: ${e.message}`);
  }
}
function quietHead(repository, pr, repo) {
  try {
    const { headRefOid: head, isDraft } = repository.pullRequest(repo, Number(pr));
    return !isDraft && repository.headRuns(repo, head).every((r) => r.status === "completed" && r.conclusion !== "action_required") ? head : null;
  } catch (e) {
    throw new Failed(`the workflow runs of pull request ${pr} were not read: ${e.message}`);
  }
}
function running(repository, pr, repo) {
  try {
    return repository.headRuns(repo, repository.pullRequest(repo, Number(pr)).headRefOid).some((r) => r.status !== "completed");
  } catch {
    return false;
  }
}
function failedLines(checks) {
  return checks.filter((c) => !UNFAILED.has(c.conclusion ?? "")).map((c) => escaped(`${c.conclusion === "CANCELLED" ? "cancel" : "fail"}: ${c.workflow ? `${c.workflow} / ` : ""}${c.name}, ${c.runId !== null ? `run ${c.runId}` : c.url || "no link"}`));
}
async function waited(pr, host, pause) {
  let required;
  let quiet = null;
  for (let reads = 0; ; await pause()) {
    const checks = host.checks(), before = quiet;
    quiet = null;
    if (checks.some((c) => c.state === "pending")) {
      reads = 0;
      continue;
    }
    const failed = failedLines(checks);
    for (const line of failed) console.log(line);
    if (failed.length) return 1;
    if (checks.length) required ??= host.required();
    if (succeeded(checks, required ?? [], false)) return 0;
    if (succeeded(checks, required ?? [], true)) {
      quiet = host.quietHead();
      if (quiet !== null && quiet === before) return 0;
    }
    if (quiet === null && host.running()) {
      reads = 0;
      continue;
    }
    if (++reads < MAX_READS || quiet !== null && reads === MAX_READS) continue;
    const missing = (required ?? []).filter((name) => !ended(checks, name));
    throw new Failed(!checks.length ? `no checks reported on pull request ${pr}` : `no success: ${missing.length ? `the required checks ${missing.map((name) => escaped(name)).join(", ")} did not pass` : required?.length ? "it is a draft or a workflow run of its head has not ended" : "no check passed"} on pull request ${pr}`);
  }
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { repo: { type: "string", short: "R" } } });
  const [pr = ""] = positionals;
  if (positionals.length !== 1 || !NUMBER.test(pr) || values.repo !== void 0 && !REPO_NAME.test(values.repo)) throw new Failed(USAGE);
  const lookup = { project: values.repo === void 0 ? process.cwd() : null, ...values.repo === void 0 ? {} : { repo: values.repo }, skipProject: true };
  const providers = resolveProviders(lookup);
  const program = hostProgram("repository", providers.repository);
  if (!program) throw new Failed(`${providers.repository} CLI not found on PATH`);
  const repository = hosted(providers, runner({ program, maxBuffer: 16 << 20 })).repository;
  const repo = values.repo ?? repoHere(repository);
  return waited(pr, { checks: () => read(repository, pr, repo), required: () => requiredOf(repository, pr, repo), quietHead: () => quietHead(repository, pr, repo), running: () => running(repository, pr, repo) }, () => sleep(INTERVAL));
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => {
    process.exitCode = code;
  }, (error) => {
    const code = error.code;
    if (!(error instanceof Failed) && code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 2;
  });
}
export {
  quietHead,
  succeeded,
  waited
};
