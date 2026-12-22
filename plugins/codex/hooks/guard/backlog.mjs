import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { BODY, CLI_FILES, CLI_PACKAGE, fill, LABEL, PLAN_UNREAD, program, READY, REMOVAL, RUNNERS, shown, SPLIT } from "./categories.mjs";
import { sessionFolder } from "./git-push.mjs";
import { optionValues, ownerLabel, readyLabel, riskLabelIn } from "./github.mjs";
import { issueRef, UNREAD_REF } from "./ready.mjs";
const spreads = (word) => word.includes(SPLIT) || /[*?[{]/.test(word);
const applies = (args) => args.some((a, i) => a === "--apply" || spreads(a) || fill(a) && args[i - 1] !== "--plan" && !a.startsWith("--plan="));
const runs = (word) => CLI_FILES.has(program(word)) || CLI_PACKAGE.test(shown(word)) || /^(?:exec|dlx|x|--|--?[a-z][a-z-]*)$/i.test(word);
function unreadPlan(command, calls, reads, writes) {
  const backlog = calls.filter((words) => program(words[0] ?? "") === "cedarloom" && words[1] === "backlog" && (words[2] === "apply" || fill(words[2] ?? "")));
  const applying = backlog.filter((words) => words[2] !== "apply" || applies(words.slice(3)));
  if (!applying.length) return void 0;
  const same = (words) => backlog.some((b) => words === b || RUNNERS.has(program(words[0] ?? "")) && words.slice(1 - b.length).join("\n") === b.slice(1).join("\n") && words.slice(1, 1 - b.length).every(runs));
  const alone = !writes && calls.every((words) => same(words) || reads(words) && program(words[0] ?? "") !== "cd");
  const moved = /\s-/.test(command.slice(0, command.indexOf("backlog")));
  return applying.find((words) => !alone || words[2] !== "apply" || words.some(spreads) || /^[~=]/.test(planOf(words)) || moved && !isAbsolute(planOf(words)));
}
const planOf = (args) => optionValues(args, "", "plan").at(-1) ?? "";
function approved(args) {
  const plan = JSON.parse(readFileSync(resolve(sessionFolder(), planOf(args)), "utf8"));
  return { repo: plan.repo, actions: plan.actions.filter((a) => a.approved === true) };
}
function backlogReadyRefs(args) {
  try {
    const { repo, actions } = approved(args);
    const refs = actions.filter((a) => a.kind === "labels" && readyLabel(a.add ?? [])).map((a) => typeof a.issue === "number" ? issueRef(`${String(repo)}#${a.issue}`) : UNREAD_REF);
    return refs.length ? refs : [UNREAD_REF];
  } catch {
    return [UNREAD_REF];
  }
}
function backlogCategory(args, allow) {
  if (!applies(args)) return null;
  let actions;
  try {
    ({ actions } = approved(args));
  } catch {
    return PLAN_UNREAD;
  }
  const labels = actions.filter((a) => a.kind === "labels");
  const added = labels.flatMap((a) => a.add ?? []);
  if (ownerLabel(added) || riskLabelIn(labels.flatMap((a) => a.remove ?? []))) return LABEL;
  if (!allow && actions.some((a) => a.kind === "close" && a.reason !== "completed")) return REMOVAL;
  if (!allow && actions.some((a) => a.kind === "edit" && a.body !== void 0)) return BODY;
  return readyLabel(added) ? READY : null;
}
export {
  backlogCategory,
  backlogReadyRefs,
  unreadPlan
};
