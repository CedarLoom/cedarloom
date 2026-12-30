#!/usr/bin/env node
// Your scorers (docs/plugins/scorers.md): lists them, writes an example, checks the files and tries one on the last finished tasks.
// Usage: node scorer.mts list [--json] | new <name> [--command] | check [--json] | try <name> [--count <n>] [--dry-run] [--json]
import { accessSync, constants, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { originRepo, userFolder } from '@cedarloom/config/config';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { sameRepo } from '@cedarloom/shared/repository';
import { continued } from '@cedarloom/shared/task-record';
import { ownerScores, taskNames } from './owner-scores.mts';
import { commandProgram, kindOf, ownPass, type Planned, projectHere, score, scorerFiles, scorerFolders, scorersOf, type Shared, sharedReads, WORKERS } from './score.mts';

const USAGE = 'usage: scorer.mts list [--json] | new <name> [--command] | check [--json] | try <name> [--count <n>] [--dry-run] [--json]';
const say = (line: string) => console.log(escaped(line));

function list(json: boolean) {
  const scorers = scorersOf(process.env, projectHere()).map(({ scorer: s, from }) => ({ name: s.name, kind: kindOf(s), from, passingScore: s.passingScore, samplingRate: s.samplingRate, description: s.description }));
  if (json) return console.log(printableJson({ scorers }, 2));
  for (const s of scorers) say(`${s.name}  ${s.kind}, ${s.from}${s.description ? `: ${s.description}` : ''}`);
}

const front = (name: string, description: string, labels: [string, number, string][]) => `---
schemaVersion: 1
name: "${name}"
description: "${description}"
scopeMode: task
labels:
${labels.map(([value, score, text]) => `  - value: ${value}\n    score: ${score}\n    description: "${text}"\n`).join('')}passingScore: 0.5
`;
const RUBRIC = (name: string) => `${front(name, 'Whether the run did what the task asked and nothing else.', [['focused', 1, 'Each change serves the task.'], ['strayed', 0, 'It changed or added what nobody asked for.']])}---
Grade whether the run stayed with its task.
`;
const COMMAND = (name: string) => `${front(name, 'Whether the run changed at most 10 files.', [['small', 1, '10 changed files or fewer.'], ['large', 0, 'More than 10 changed files.']])}command: [node, check.mjs]
---
`;
const SCRIPT = `// Reads the finished task as JSON on standard input and prints one label with a reason.
import { readFileSync } from 'node:fs';

const { changedFiles } = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify({ label: changedFiles.length > 10 ? 'large' : 'small', reason: \`Changed files: \${changedFiles.length}.\` }));
`;

function create(name: string, command: boolean) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error('a scorer name is up to 64 lowercase letters, digits and -, and starts with a letter or digit');
  const scorers = join(userFolder(process.env), 'scorers'), folder = join(scorers, name);
  // Two of one name would refuse every scorer of the folder.
  const same = scorerFiles(scorers, false).find((s) => s.scorer?.name === name);
  if (same) throw new Error(`${same.file}: a scorer is named ${name} already`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // wx: a file of yours is never overwritten.
  writeFileSync(join(folder, 'scorer.md'), command ? COMMAND(name) : RUBRIC(name), { flag: 'wx' });
  if (command) try { writeFileSync(join(folder, 'check.mjs'), SCRIPT, { flag: 'wx' }); } catch (e) {
    // Else the new scorer would run the check.mjs that was there.
    rmSync(join(folder, 'scorer.md'));
    throw e;
  }
  say(`wrote ${join(folder, 'scorer.md')}${command ? ' and check.mjs' : ''}; try it: cedarloom scorer try ${name}`);
}

// Every problem of your folder and this repository's, and of each command's program; the exit status is 1 where there is one.
function check(json: boolean) {
  const findings: { file: string; line: number | null; message: string }[] = [];
  let checked = 0;
  for (const { folder, inRepo } of scorerFolders(process.env, projectHere()).slice(1)) {
    const names = new Set<string>();
    for (const { file, scorer, findings: found } of scorerFiles(folder, inRepo)) {
      checked++;
      findings.push(...found.map(({ line, message }) => ({ file, line, message })));
      if (!scorer) continue;
      if (names.has(scorer.name)) findings.push({ file, line: null, message: `two scorers are named ${scorer.name}` });
      names.add(scorer.name);
      if (!scorer.command) continue;
      try {
        const program = commandProgram(scorer.command);
        if (!program || !statSync(program).isFile()) throw new Error('no file');
        accessSync(program, constants.X_OK);
      } catch { findings.push({ file, line: null, message: `command: ${scorer.command.argv[0]} is no program that can run` }); }
    }
  }
  if (findings.length) process.exitCode = 1;
  if (json) return console.log(printableJson({ checked, findings }, 2));
  for (const f of findings) say(`${f.file}${f.line === null ? '' : `:${f.line}`}: ${f.message}`);
  if (!findings.length) say(`${checked} scorer files, no problem`);
}

// The last count tasks with an ended worker job, newest first, of repo where given, by the name of taskNames: a job of a task's pull
// request alone is no task of its own, as score() grades every job of the task.
function lastTasks({ events }: Shared, count: number, repo: string | undefined) {
  const tasks = new Map<string, { repo: string; n: number }>(), nameOf = taskNames(events);
  for (const e of events.toSorted((a, b) => b.at.localeCompare(a.at))) {
    const n = e.issue ?? e.pr;
    if (e.event !== 'ended' || !WORKERS.includes(e.kind) || continued(e.outcome) || n === null || (repo !== undefined && !sameRepo(e.repo, repo))) continue;
    const name = nameOf(e.repo, e.issue, e.pr)!;
    if (tasks.size < count && !tasks.has(name)) tasks.set(name, { repo: e.repo, n });
  }
  return tasks;
}

function attempt(name: string, count: number, dryRun: boolean, json: boolean) {
  const project = projectHere();
  const scorers = scorersOf(process.env, project);
  const found = scorers.find((s) => s.scorer.name === name);
  if (!found) throw new Error(`no scorer named ${name}; the scorers are ${scorers.map((s) => s.scorer.name).join(', ')}`);
  const shared = sharedReads({ project });
  // A repository's scorer grades that repository's tasks alone.
  const tasks = lastTasks(shared, count, found.from === 'repository' ? originRepo(project!) ?? '' : undefined);
  const problems: string[] = [];
  const log = (line: string) => { if (!problems.includes(line)) problems.push(line); };
  const graded = [...tasks].filter(([ref, task]) => {
    if (shared.configOf(task.repo).features.judge) return true;
    log(`${ref}: features.judge is off. Turn it on in the user or local config: cedarloom config set features.judge true`);
    return false;
  });
  const plan: Planned[] = [];
  for (const [, task] of graded) score({ shared, task, only: found.scorer, plan, log });
  const tokens = plan.reduce((sum, p) => sum + p.tokens, 0);
  // The cost before the first judge call.
  (json ? console.error : console.log)(`${name}: jobs: ${plan.length}, tasks: ${graded.length}, about ${tokens} input tokens${found.scorer.command ? ' (a command costs none)' : ''}`);
  const rows = dryRun ? [] : graded.flatMap(([, task]) => score({ shared, task, only: found.scorer, log }));
  const owner = ownerScores(process.env, shared.events), nameOf = taskNames(shared.events);
  const compared = rows.flatMap((r) => {
    const task = r.repo && nameOf(r.repo, r.issue, r.pr);
    const mine = task ? ownPass(owner, task, r) : undefined;
    return mine === undefined ? [] : [{ task, agreed: r.passed === mine }];
  });
  const agreement = { tasks: new Set(compared.map((c) => c.task)).size, grades: compared.length, agreed: compared.filter((c) => c.agreed).length };
  if (json) return console.log(printableJson({ scorer: name, tokens, jobs: plan.map(({ job, tokens: t }) => ({ job, tokens: t })), ...(dryRun ? {} : { rows, agreement }), problems }, 2));
  for (const line of problems) console.error(escaped(line));
  if (dryRun) return say('a dry run: nothing graded');
  for (const r of rows) say(`${r.repo}#${r.issue ?? r.pr} ${r.job}: ${r.label} (${r.score}${r.passed ? ', passed' : ''}): ${r.reason}`);
  say(agreement.grades ? `agrees with your own scores in ${agreement.agreed} of ${agreement.grades} grades, on ${agreement.tasks} tasks you scored` : 'you scored none of these tasks, so there is nothing to agree with');
  say('nothing saved');
}

function main() {
  const { values, positionals: [sub, name, ...more] } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' }, command: { type: 'boolean' }, count: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const json = values.json ?? false;
  if (more.length) throw new Error(USAGE);
  if (sub === 'list' && !name) return list(json);
  if (sub === 'check' && !name) return check(json);
  if (sub === 'new' && name) return create(name, values.command ?? false);
  const count = Number(values.count ?? 5);
  if (sub === 'try' && name && Number.isInteger(count) && count >= 1 && count <= 50) return attempt(name, count, values['dry-run'] ?? false, json);
  throw new Error(USAGE);
}

try {
  main();
} catch (e) {
  // The message may quote a repository's scorer file.
  for (const line of (e as Error).message.split('\n')) console.error(escaped(line));
  process.exitCode = 1;
}
