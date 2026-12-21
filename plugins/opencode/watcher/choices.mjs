import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { NEEDS_HUMAN, rankOf, REPO_LEVELS } from "../shared/order.mjs";
import { rows, since, tasksFile } from "./tasks.mjs";
const RISKS = ["routine", "elevated", "critical"];
const KINDS = {
  "usage cap": ["always", "routine", "go on by the usual rules without the needs-human label"],
  retry: ["always", "routine", "one more build worker"],
  "out of time": ["critical", "elevated", "go on by the usual rules without the needs-human label"],
  "safety stop": ["critical", "elevated", "one more follow-up"],
  "left open": ["critical", "elevated", "leave the pull request open without the needs-human label"],
  "issue open": ["critical", "elevated", "leave the issue open without the needs-human label"],
  "outside threads": ["critical", "critical", "leave the pull request open without the needs-human label"],
  merge: ["critical", "critical", "merge"],
  "sensitive merge": ["critical", "critical", "merge"],
  "owner-path merge": ["critical", "critical", "merge"],
  "dependency merge": ["critical", "critical", "merge"],
  "release merge": ["critical", "critical", "merge"],
  close: ["critical", "critical", "close the issue as completed"],
  "plan accepted": ["elevated", "elevated", "file each item of the plan as its own issue and close the plan"]
};
const WORKER = { elevated: "routine", critical: "elevated", never: "critical" };
const asksOf = (ask) => NEEDS_HUMAN[rankOf(ask) - 1];
const ROWS = {
  "usage cap": ["cappedStop", "routine"],
  retry: ["questions", "routine"],
  "out of time": ["cappedStop", "critical"],
  "safety stop": ["questions", "critical"],
  "left open": ["questions", "critical"],
  "issue open": ["questions", "critical"],
  "outside threads": ["questions", "critical"],
  merge: ["merge", "critical"],
  "sensitive merge": ["sensitivePaths", "critical"],
  // Its action is the owner-only kind the merge was taken past (Taken.action); the row here stands for kinds not named.
  "owner-path merge": ["gatePaths", "critical"],
  "dependency merge": ["dependencies", "critical"],
  "release merge": ["release", "critical"],
  close: ["closes", "critical"],
  "plan accepted": ["plans", "elevated"]
};
const rowOfTaken = (c) => {
  const [row, own] = c.kind === "worker" ? ["questions", WORKER[c.ask]] : ROWS[c.kind];
  const action = c.action ?? row;
  return [action, RISKS[Math.max(RISKS.indexOf(own), RISKS.indexOf(c.risk ?? "routine"))]];
};
function choiceOf(c, url, at = (/* @__PURE__ */ new Date()).toISOString()) {
  const [asks, risk, choice] = c.kind === "worker" ? [asksOf(c.ask), WORKER[c.ask], ""] : KINDS[c.kind];
  return { at, task: `${c.repo}#${c.n}`, reason: c.reason, ask: c.ask, asks, choice: c.choice ?? choice, url, risk: c.risk && RISKS.indexOf(c.risk) > RISKS.indexOf(risk) ? c.risk : risk };
}
const choicesFile = () => join(dirname(tasksFile()), "choices.jsonl");
const readChoices = (file) => rows(file).map((c) => c.asks === "every" ? { ...c, asks: "always" } : c).filter((c) => typeof c.at === "string" && !Number.isNaN(Date.parse(c.at)) && typeof c.task === "string" && typeof c.choice === "string" && Object.hasOwn(WORKER, c.ask ?? "") && REPO_LEVELS.includes(c.asks ?? "") && RISKS.includes(c.risk ?? ""));
function main(args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" }, since: { type: "string" } } });
  const from = values.since === void 0 ? "" : since(values.since);
  const list = readChoices(choicesFile()).filter((c) => new Date(c.at).toISOString() >= from).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log("no defaults taken");
  const rows2 = [["TIME", "TASK", "RISK", "LEVEL", "ASKS", "CHOICE", "REASON", "LINK"], ...list.map((c) => [
    c.at.slice(0, 16).replace("T", " "),
    c.task,
    c.risk,
    c.ask,
    c.asks,
    cut(c.choice),
    cut(c.reason),
    c.url ?? ""
  ])];
  const widths = rows2[0].map((_, i) => Math.max(...rows2.map((r) => r[i].length)));
  for (const r of rows2) console.log(r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd());
}
const cut = (text) => {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
};
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`choices: ${e.message}`);
    process.exitCode = 1;
  }
}
export {
  choiceOf,
  choicesFile,
  readChoices,
  rowOfTaken
};
