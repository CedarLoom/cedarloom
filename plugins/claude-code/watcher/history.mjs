import { mkdirSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { redact } from "../core/redact.mjs";
import { ACTIONS, append } from "./common.mjs";
import { choicesFile, readChoices } from "./choices.mjs";
import { read, rows, scope, since, tasksFile } from "./tasks.mjs";
const text = (v) => typeof v === "string" && v ? v : null;
const safe = (v) => {
  const t = text(v);
  return t === null ? null : redact(t);
};
function recorded(json, at = (/* @__PURE__ */ new Date()).toISOString()) {
  const r = JSON.parse(json);
  const c = r["config"];
  if (!["cli", "app"].includes(String(r["actor"])) || !["ok", "refused"].includes(String(r["outcome"])) || !text(r["command"]) || !text(r["target"])) throw new Error("not an action: actor, command, target and outcome are required");
  return {
    at,
    actor: r["actor"],
    command: text(r["command"]),
    target: safe(r["target"]),
    repo: text(r["repo"]),
    outcome: r["outcome"],
    reason: safe(r["reason"]),
    config: c ? { scope: String(c["scope"]), key: String(c["key"]), before: c["before"] ?? null, after: c["after"] ?? null, redacted: c["redacted"] === true } : null
  };
}
function history(from, repo) {
  const keep = scope(repo === void 0 ? [] : [repo], []);
  const actions = rows(ACTIONS).filter((a) => typeof a.at === "string" && !Number.isNaN(Date.parse(a.at)) && typeof a.command === "string" && typeof a.target === "string").map((a) => ({ at: a.at, kind: "action", actor: a.actor === "app" ? "app" : "cli", repo: a.repo ?? null, command: a.command, target: a.target, outcome: a.outcome ?? null, reason: a.reason ?? null, config: a.config ?? null }));
  const tasks = read(tasksFile()).map((e) => ({
    at: e.at,
    kind: "task",
    actor: "watcher",
    repo: e.repo,
    command: e.event,
    target: `${e.repo}#${e.pr ?? e.issue ?? ""}`,
    outcome: e.event === "ended" ? e.outcome ?? "done" : e.event === "closed" ? e.state : null,
    reason: e.event === "ended" ? e.reason?.text ?? null : null,
    config: null
  }));
  const choices = readChoices(choicesFile()).map((c) => ({ at: c.at, kind: "choice", actor: "watcher", repo: c.task.split("#")[0] ?? null, command: "default taken", target: c.task, outcome: null, reason: c.reason, config: null }));
  return [...actions, ...tasks, ...choices].filter((e) => new Date(e.at).toISOString() >= from && keep(e.repo)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
function main(args) {
  if (args[0] === "record") {
    const row = recorded(args[1] ?? "");
    mkdirSync(dirname(ACTIONS), { recursive: true, mode: 448 });
    return append(ACTIONS, row);
  }
  const { values } = parseArgs({ args, options: { json: { type: "boolean" }, since: { type: "string" }, repo: { type: "string" } } });
  const list = history(values.since === void 0 ? "" : since(values.since), values.repo);
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log("no history");
  for (const e of list) console.log(`${e.at.slice(0, 16).replace("T", " ")}  ${e.actor.padEnd(7)}  ${e.command}  ${e.target}${e.outcome ? `  ${e.outcome}` : ""}`);
}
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
    console.error(`history: ${e.message}`);
    process.exitCode = 1;
  }
}
export {
  history,
  recorded
};
