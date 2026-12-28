import {
  redact
} from "./POQ2GIGZ.mjs";
import {
  stamp
} from "./LD2IPSV3.mjs";
import {
  doneLines
} from "./EAD4KRJL.mjs";
import {
  withLock
} from "./WRY5HSJP.mjs";
import {
  escaped
} from "./GCO66XZR.mjs";
import {
  stateFolder
} from "./IVGHOCES.mjs";
import {
  loosestAsking
} from "./GSE6EHR3.mjs";

// node_modules/@cedarloom/config/src/removal-log.mjs
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
function append(level, line, env) {
  const dir = join(stateFolder(env), "watcher");
  mkdirSync(dir, { recursive: true, mode: 448 });
  appendFileSync(join(dir, "watcher.log"), `${stamp(level, escaped(line))}
`, { mode: 384 });
}
var WAITS = "waits for your answer: ";
function logRemoval(repo, issue, command, env = process.env, asked = false) {
  append("warn", `${repo}#${issue}: ${asked ? WAITS : ""}removal or body edit passed by autonomy.actions.removals: ${redact(command).slice(0, 500)}`, env);
}
function logBodyEdit(repo, issue, change, env = process.env, asked = false) {
  append(change.includes(GONE) ? "warn" : "info", `${repo}${/[/?]/.test(repo) ? "#" : "-"}${issue}: ${asked ? WAITS : ""}a session edits its text: ${redact(change).slice(0, 2e3)}`, env);
}
var KEEPS_TEXT = /* @__PURE__ */ new Set(["github", "gitea", "forgejo", "linear"]);
var GONE = "Done when items gone: ";
function bodyChange(was, now) {
  const kept = new Set(doneLines(now));
  const gone = doneLines(was).filter((line) => !kept.has(line));
  return `${was.length} to ${now.length} characters, ${gone.length ? `${GONE}${gone.map((line) => `"${line}"`).join("; ")}` : "no Done when item gone"}`;
}

// node_modules/@cedarloom/config/src/ready-label.mjs
import { appendFileSync as appendFileSync2, mkdirSync as mkdirSync2 } from "node:fs";
import { join as join2 } from "node:path";
function readyDecision(targets, command, classOf, ask) {
  const passes = [];
  let refused = false;
  for (const { repo, n, labels, added } of targets) {
    const risk = n === null || labels === null ? "critical" : classOf(labels, added);
    const { answer, level } = ask({ repo, label: labels }, risk);
    if (answer === "ask") refused = true;
    else passes.push({ repo: repo ?? "?", issue: n, command, answer, level, risk });
  }
  return { refused, passes };
}
function logReady({ repo, issue, command, answer, level, risk }, env = process.env, asked = false) {
  const dir = join2(stateFolder(env), "watcher");
  mkdirSync2(dir, { recursive: true, mode: 448 });
  const at = (/* @__PURE__ */ new Date()).toISOString(), task = issue === null ? repo : `${repo}#${issue}`, waits = asked ? WAITS : "", reason = `${waits}a session ${asked ? "adds the ready label or queues" : "added the ready label or queued"} the issue`;
  const decided = { pull: null, row: { action: "ready", risk, answer } };
  const file = join2(dir, "choices.jsonl");
  const add = (line) => withLock(`${file}.lock`, () => appendFileSync2(file, `
${JSON.stringify(line)}`, { mode: 384 }), 1e4);
  if (answer === "allow") {
    appendFileSync2(join2(dir, "watcher.log"), `${stamp("info", escaped(`${task}: ${waits}ready label or queue entry passed by autonomy.actions.ready allow: ${redact(command).slice(0, 500)}`))}
`, { mode: 384 });
    return add({ at, task, reason, ...decided });
  }
  return add({ at, task, reason, ask: level, asks: loosestAsking(risk), choice: `${waits}the issue may start`, url: null, risk, ...decided });
}

// node_modules/@cedarloom/shared/src/help.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

export {
  logRemoval,
  logBodyEdit,
  KEEPS_TEXT,
  bodyChange,
  readyDecision,
  logReady,
  help
};
