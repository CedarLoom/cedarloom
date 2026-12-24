#!/usr/bin/env node
// The CedarLoom labels: lists the ones a repository lacks and creates the approved ones through its issue provider.
// The names are the repository's by its user and local config (labels in packages/config/src/config.mts).
// Usage: node labels.mjs missing <owner/repo> < names.json (the repository's label names as a JSON list, or null for a tracker that keeps none)
//        node labels.mjs create <owner/repo> <label>...
// Exit 0 ok, 1 a label could not be created, 2 usage error.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GRADES, resolveConfig } from "@cedarloom/config/config";
import { EFFORTS } from "@cedarloom/hosts/claude";
import { hosted, hostProgram, runner } from "@cedarloom/providers/registry";
import { ISSUE_PROVIDERS } from "@cedarloom/contracts/tracker";
import { help } from "@cedarloom/shared/help";
const LABELS = [
  ["plan", "CedarLoom may read and plan the issue and ask on it; it does not start work."],
  ["decision", "A question waits for the owner."],
  ["deferred", "The owner parked it: it does not start and the question queue skips it."],
  ["followUp", "Found during other work, sized for one pull request; the owner chooses whether it starts."],
  ["triage", "Filed through the issue template; the owner reads it before adding another label."],
  ["removalOk", "The owner consents to closing it as not planned or a duplicate, or to a text edit the guard refuses."],
  ["fromBacklog", "A backlog run's plan: nothing changed. The owner accepts its items or closes it."],
  ["fromMaintain", "A maintain run's plan: nothing changed. The owner accepts its items or closes it."],
  ["planAccepted", "The owner accepts the plan: its accepted items are filed as issues."],
  ["uncapped", "Lifts the usage caps of this task when a writer adds it"],
  ["needsHuman", "Waits for the owner"],
  ["refine", "A run refines its text, then takes this label off; with the ready label, the build follows."],
  ["risk", "The task is routine. Of two risk labels the higher counts.", "routine"],
  ["risk", "The task is elevated. Of two risk labels the higher counts.", "elevated"],
  ["risk", "The task is critical. Of two risk labels the higher counts.", "critical"],
  ...GRADES.map((grade) => ["model", `Runs the task's steps on the ${grade} grade, within its risk class's floor. A writer adds it.`, grade]),
  ...EFFORTS.map((effort) => ["effort", `Runs the task's steps at ${effort} effort, within its risk class's floor. A writer adds it.`, effort])
];
const key = (name) => name.toLowerCase();
const labelSet = (repo) => {
  const { labels } = resolveConfig({ project: null, repo });
  return LABELS.map(([role, description, value]) => ({ name: value ? `${labels[role]}:${value}` : labels[role], description }));
};
function missing(repo, existing) {
  const listed = JSON.parse(existing);
  if (listed === null || ISSUE_PROVIDERS[resolveConfig({ project: null, repo }).providers.issues]?.support.createLabel?.level === "emulated") return [];
  const names = new Set(listed.map(key));
  return labelSet(repo).filter((label) => !names.has(key(label.name)));
}
function create(repo, names, gh) {
  let ran = [];
  const providers = resolveConfig({ project: null, repo }).providers;
  const tracker = hosted(providers, (args, input) => {
    ran = args;
    return gh(args, input);
  }).issues;
  const set = labelSet(repo);
  const unknown = names.filter((name) => !set.some((label) => label.name === name));
  if (unknown.length) throw new Error(`not a CedarLoom label: ${unknown.join(", ")}`);
  const failed = [];
  for (const { name, description } of set.filter((label) => names.includes(label.name))) {
    try {
      tracker.createLabel(repo, { name, description });
    } catch {
      failed.push(`gh ${ran.map((a) => /^[\w:./-]+$/.test(a) ? a : JSON.stringify(a)).join(" ")}`);
    }
  }
  return failed;
}
function run(argv) {
  const [command, ...rest] = argv;
  if (command === "missing" && rest.length === 1) {
    for (const { name, description } of missing(rest[0], readFileSync(0, "utf8"))) console.log(`${name}	${description}`);
    return 0;
  }
  if (command === "create" && rest.length > 1) {
    const providers = resolveConfig({ project: null, repo: rest[0] }).providers;
    const program = hostProgram("issues", providers.issues);
    if (!program) throw new Error(`${providers.issues} CLI is not in an absolute folder of PATH`);
    const failed = create(rest[0], rest.slice(1), runner({ program, stderr: "inherit", timeout: 6e4 }));
    for (const line of failed) console.log(`not created: ${line}`);
    return failed.length ? 1 : 0;
  }
  console.error("usage: node labels.mjs missing <owner/repo> < names.json | create <owner/repo> <label>...");
  return 2;
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
export {
  create,
  missing
};
