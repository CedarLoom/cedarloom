import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { stamp } from "../shared/log.mjs";
import { NEEDS_HUMAN, rankOf } from "../shared/order.mjs";
import { escaped } from "./policy.mjs";
import { redact } from "./redact.mjs";
import { stateFolder } from "./state.mjs";
function readyDecision(targets, command, classOf, ask) {
  const passes = [];
  let refused = false;
  for (const { repo, n, labels, body } of targets) {
    const risk = n === null || labels === null ? "critical" : classOf(labels, body);
    const { answer, level } = ask({ repo, label: labels }, risk);
    if (answer === "ask") refused = true;
    else passes.push({ repo: repo ?? "?", issue: n, command, answer, level, risk });
  }
  return { refused, passes };
}
function logReady({ repo, issue, command, answer, level, risk }, env = process.env) {
  const dir = join(stateFolder(env), "watcher");
  mkdirSync(dir, { recursive: true, mode: 448 });
  const task = issue === null ? repo : `${repo}#${issue}`;
  if (answer === "allow") {
    appendFileSync(join(dir, "watcher.log"), `${stamp("info", escaped(`${task}: ready label passed by actions.ready allow: ${redact(command).slice(0, 500)}`))}
`, { mode: 384 });
    return;
  }
  const choice = { at: (/* @__PURE__ */ new Date()).toISOString(), task, reason: "a session added the ready label", ask: level, asks: NEEDS_HUMAN[rankOf(level) - 1], choice: "the ready label added", url: null, risk };
  appendFileSync(join(dir, "choices.jsonl"), `
${JSON.stringify(choice)}`, { mode: 384 });
}
export {
  logReady,
  readyDecision
};
