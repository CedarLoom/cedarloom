#!/usr/bin/env node
// The CedarLoom labels: lists the ones a repository lacks and creates the approved ones through its issue provider.
// The names are the repository's by its user and local config (labels in packages/config/src/config.mts).
// Usage: node labels.mts missing <owner/repo> < names.json (the repository's label names as a JSON list, or null for a tracker that keeps none)
//        node labels.mts create <owner/repo> <label>...
// Exit 0 ok, 1 a label could not be created, 2 usage error.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GRADES, resolveConfig, type LabelRole } from '@cedarloom/config/config';
import { EFFORTS } from '@cedarloom/hosts/claude';
import { hosted, hostProgram, runner } from '@cedarloom/providers/registry';
import { ISSUE_PROVIDERS, type Run } from '@cedarloom/contracts/tracker';
import { help } from '@cedarloom/shared/help';

// GitHub takes a label description of 100 characters or fewer: https://docs.github.com/rest/issues/labels#create-a-label
// A third member names a label <prefix>:<it> of a prefix role.
const LABELS: [LabelRole, string, string?][] = [
  ['plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'],
  ['decision', 'A question waits for the owner.'],
  ['deferred', 'The owner parked it: it does not start and the question queue skips it.'],
  ['followUp', 'Found during other work, sized for one pull request; the owner chooses whether it starts.'],
  ['triage', 'Filed through the issue template; the owner reads it before adding another label.'],
  ['removalOk', 'The owner consents to closing it as not planned or a duplicate, or to a text edit the guard refuses.'],
  ['fromBacklog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."],
  ['fromMaintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."],
  ['planAccepted', 'The owner accepts the plan: its accepted items are filed as issues.'],
  ['uncapped', 'Lifts the usage caps of this task when a writer adds it'],
  ['needsHuman', 'Waits for the owner'],
  ['refine', 'A run refines its text, then takes this label off; with the ready label, the build follows.'],
  ['risk', 'The task is routine. Of two risk labels the higher counts.', 'routine'],
  ['risk', 'The task is elevated. Of two risk labels the higher counts.', 'elevated'],
  ['risk', 'The task is critical. Of two risk labels the higher counts.', 'critical'],
  ...GRADES.map((grade): [LabelRole, string, string] => ['model', `Runs the task's steps on the ${grade} grade, within its risk class's floor. A writer adds it.`, grade]),
  ...EFFORTS.map((effort): [LabelRole, string, string] => ['effort', `Runs the task's steps at ${effort} effort, within its risk class's floor. A writer adds it.`, effort]),
];

// GitHub matches label names without regard to case.
const key = (name: string) => name.toLowerCase();

// The set by repo's names.
const labelSet = (repo: string) => {
  const { labels } = resolveConfig({ project: null, repo });
  return LABELS.map(([role, description, value]) => ({ name: value ? `${labels[role]}:${value}` : labels[role], description }));
};

// The labels of repo's set that `existing`, the JSON of the issue provider's labelNames, lacks: none where it keeps no list, or makes a
// label only once an item carries it (createLabel emulated), as there is none to create.
export function missing(repo: string, existing: string) {
  const listed = JSON.parse(existing) as string[] | null;
  if (listed === null || ISSUE_PROVIDERS[resolveConfig({ project: null, repo }).providers.issues]?.support.createLabel?.level === 'emulated') return [];
  const names = new Set(listed.map(key));
  return labelSet(repo).filter((label) => !names.has(key(label.name)));
}

// Creates each named label of the set through the issue provider over `gh`, which runs one gh call and throws when it fails. Returns
// the gh commands that failed, as they ran.
export function create(repo: string, names: string[], gh: Run): string[] {
  let ran: string[] = [];
  const providers = resolveConfig({ project: null, repo }).providers;
  const tracker = hosted(providers, (args, input) => { ran = args; return gh(args, input); }).issues;
  const set = labelSet(repo);
  const unknown = names.filter((name) => !set.some((label) => label.name === name));
  if (unknown.length) throw new Error(`not a CedarLoom label: ${unknown.join(', ')}`);
  const failed: string[] = [];
  for (const { name, description } of set.filter((label) => names.includes(label.name))) {
    try {
      tracker.createLabel(repo, { name, description });
    } catch {
      failed.push(`gh ${ran.map((a) => (/^[\w:./-]+$/.test(a) ? a : JSON.stringify(a))).join(' ')}`);
    }
  }
  return failed;
}

function run(argv: string[]) {
  const [command, ...rest] = argv;
  if (command === 'missing' && rest.length === 1) {
    for (const { name, description } of missing(rest[0]!, readFileSync(0, 'utf8'))) console.log(`${name}\t${description}`);
    return 0;
  }
  if (command === 'create' && rest.length > 1) {
    const providers = resolveConfig({ project: null, repo: rest[0]! }).providers;
    const program = hostProgram('issues', providers.issues);
    if (!program) throw new Error(`${providers.issues} CLI is not in an absolute folder of PATH`);
    const failed = create(rest[0]!, rest.slice(1), runner({ program, stderr: 'inherit', timeout: 60_000 }));
    for (const line of failed) console.log(`not created: ${line}`);
    return failed.length ? 1 : 0;
  }
  console.error('usage: node labels.mts missing <owner/repo> < names.json | create <owner/repo> <label>...');
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 2;
  }
}
