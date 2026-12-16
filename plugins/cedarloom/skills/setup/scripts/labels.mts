#!/usr/bin/env node
// The CedarLoom labels: lists the ones a repository lacks and creates the approved ones through its issue provider.
// Usage: node labels.mts missing < names.json (the repository's label names as a JSON list, or null for a tracker that keeps none)
//        node labels.mts create <owner/repo> <label>...
// Exit 0 ok, 1 a label could not be created, 2 usage error.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../../../core/config.mts';
import { hosted, hostProgram, runner } from '../../../core/registry.mts';
import type { Run } from '../../../providers/repository/contract.mts';
import { help } from '../../../core/help.mts';

// GitHub takes a label description of 100 characters or fewer: https://docs.github.com/rest/issues/labels#create-a-label
const LABELS: [string, string][] = [
  ['cl:plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'],
  ['cl:needs-human', 'A question waits for the owner.'],
  ['cl:deferred', 'The owner parked it: it does not start and the question queue skips it.'],
  ['cl:follow-up', 'Found during other work, sized for one pull request; the owner chooses whether it starts.'],
  ['cl:triage', 'Filed through the issue template; the owner reads it before adding another label.'],
  ['cl:removal-ok', 'The owner consents to closing it as not planned or a duplicate, or to dropping Done when items.'],
  ['cl:from-backlog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."],
  ['cl:from-maintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."],
  ['cl:plan-accepted', 'The owner accepts the plan: its accepted items are filed as issues.'],
  ['cl:uncapped', 'Lifts the usage caps of this task when a writer adds it'],
  ['needs-owner', 'Waits for the owner'],
];

// GitHub matches label names without regard to case.
const key = (name: string) => name.toLowerCase();

const labelSet = () => LABELS.map(([name, description]) => ({ name, description }));

// The labels of the set that `existing`, the JSON of the issue provider's labelNames, lacks: none where it keeps no list.
export function missing(existing: string) {
  const listed = JSON.parse(existing) as string[] | null;
  if (listed === null) return [];
  const names = new Set(listed.map(key));
  return labelSet().filter((label) => !names.has(key(label.name)));
}

// Creates each named label of the set through the issue provider over `gh`, which runs one gh call and throws when it fails. Returns
// the gh commands that failed, as they ran.
export function create(repo: string, names: string[], gh: Run): string[] {
  let ran: string[] = [];
  const providers = resolveConfig({ project: null, repo }).providers;
  const tracker = hosted(providers, (args, input) => { ran = args; return gh(args, input); }).issues;
  const set = labelSet();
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
  if (command === 'missing' && rest.length === 0) {
    for (const { name, description } of missing(readFileSync(0, 'utf8'))) console.log(`${name}\t${description}`);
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
  console.error('usage: node labels.mts missing < names.json | create <owner/repo> <label>...');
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
