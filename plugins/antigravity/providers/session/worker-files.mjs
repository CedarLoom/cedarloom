import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseQuestion } from "../../core/question.mjs";
import { checkFiled } from "../../core/journal.mjs";
import { originMatch } from "../../core/registry.mjs";
import { VERDICTS } from "../../core/verdict.mjs";
import { GATE_LOG, GATE_RUN, POINT_FILES } from "../../core/point-step.mjs";
import { sameRepo } from "../../shared/repository.mjs";
const RESULT = ".cedarloom/result.json";
const PR_FIELDS = ".cedarloom/pull-request.json";
const FLOW_DRAFT = ".cedarloom/draft.json";
function prOf(pr, origin) {
  let matched;
  try {
    matched = originMatch(origin().trim());
  } catch (e) {
    throw new Error(`${RESULT}: pr not checked: ${e.message}`);
  }
  if (matched === void 0) throw new Error(`${RESULT}: pr not checked: origin's URL names no repository on a configured host`);
  const { repo, links } = matched;
  const link = typeof pr === "string" ? links.parseWebUrl(pr) : void 0;
  const n = Number.isSafeInteger(pr) && pr > 0 ? pr : link?.kind === "pullRequest" && sameRepo(link.repo, repo) ? link.number : void 0;
  if (n === void 0) throw new Error(`${RESULT}: pr is no pull request URL or number of ${repo}`);
  return links.webUrl(repo, { kind: "pullRequest", number: n });
}
function readResult(worktree, origin) {
  let fd;
  try {
    fd = openSync(join(worktree, RESULT), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Error(`${RESULT} unreadable: ${e.message}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${RESULT} is no regular file`);
    const raw = JSON.parse(readFileSync(fd, "utf8"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${RESULT} is no JSON object`);
    const r = raw;
    const text = (key) => {
      const v = r[key] ?? null;
      if (v !== null && typeof v !== "string") throw new Error(`${RESULT}: ${key} is no string`);
      return v;
    };
    const followUps = r["followUps"] ?? [];
    if (!Array.isArray(followUps) || followUps.some((f) => typeof f !== "string")) throw new Error(`${RESULT}: followUps is no list of strings`);
    const drafts = r["drafts"];
    if (drafts !== void 0 && !Array.isArray(drafts)) throw new Error(`${RESULT}: drafts is no list`);
    const pr = r["pr"] ?? null;
    const selectedIndex = r["selectedIndex"] ?? null;
    if (selectedIndex !== null && !(Number.isSafeInteger(selectedIndex) && selectedIndex >= 0)) throw new Error(`${RESULT}: selectedIndex is no whole number from 0`);
    const filed = r["filed"];
    if (filed !== void 0) try {
      checkFiled(filed);
    } catch (e) {
      throw new Error(`${RESULT}: ${e.message}`);
    }
    const rawQuestion = r["question"];
    let question = null;
    if (rawQuestion !== void 0 && rawQuestion !== null) {
      try {
        question = parseQuestion(rawQuestion);
      } catch (e) {
        throw new Error(`${RESULT}: ${e.message}`);
      }
    }
    return { pr: pr === null ? null : prOf(pr, origin), summary: text("summary"), followUps, question, default: text("default"), done: text("done"), reason: text("reason"), rerun: text("rerun"), ...drafts === void 0 ? {} : { drafts }, ...selectedIndex === null ? {} : { selectedIndex }, ...filed === void 0 ? {} : { filed } };
  } finally {
    closeSync(fd);
  }
}
const BRIEF = ".cedarloom/brief.md";
const PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
const EXCLUDED = [RESULT, BRIEF, VERDICTS, POINT_FILES, GATE_LOG, GATE_RUN, PR_FIELDS, FLOW_DRAFT, ".cedarloom/knowledge/", ".cedarloom/backlog/"];
function readBrief(path) {
  const text = readFileSync(path, "utf8");
  if (!text.trim()) throw new Error(`brief-empty: the brief file ${path} holds no text`);
  return text;
}
function writeBrief(worktree, brief) {
  const folder = join(worktree, ".cedarloom");
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error(".cedarloom in the worktree is no folder");
  writeFileSync(join(worktree, BRIEF), brief, { flag: "wx" });
}
function clearRun(worktree) {
  let folder = false;
  try {
    folder = lstatSync(join(worktree, ".cedarloom")).isDirectory();
  } catch {
  }
  if (folder) for (const file of [BRIEF, RESULT]) rmSync(join(worktree, file), { force: true });
}
export {
  BRIEF,
  EXCLUDED,
  FLOW_DRAFT,
  PROMPT,
  PR_FIELDS,
  RESULT,
  clearRun,
  readBrief,
  readResult,
  writeBrief
};
