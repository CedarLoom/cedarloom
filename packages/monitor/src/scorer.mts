#!/usr/bin/env node
// Your scorers (docs/plugins/scorers.md): lists them, writes an example or one of a sentence, copies a built-in one to change,
// checks the files and tries one on the last finished tasks.
// Usage: node scorer.mts list [--json] | new <name> [--command | --rubric <text> [--partly]] | copy <name> | edit <name> --rubric <text>
//        | reset <name> | check [--json] | try <name> [--repo <owner/repo>] [--count <n>] [--dry-run] [--json]
import { accessSync, constants, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { originRepo, projectFolder, resolveConfig, userFolder } from '@cedarloom/config/config';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { FRONT_MATTER } from '@cedarloom/shared/front-matter';
import { sameRepo } from '@cedarloom/shared/repository';
import { watchedClones } from '@cedarloom/watcher/common';
import { since } from '@cedarloom/watcher/tasks';
import { continued } from '@cedarloom/shared/task-record';
import { ownerScores, taskNames } from './owner-scores.mts';
import { commandProgram, kindOf, ownPass, type Planned, projectHere, promptTokens, score, scorerFiles, scorerFolders, scorersOf, type Shared, sharedReads, WORKERS } from './score.mts';
import { type Scorer, scorerOf } from './scorer-file.mts';
import { SCRIPT_SCORERS } from './scorers/scripts.mts';

const USAGE = 'usage: scorer.mts list [--json] | new <name> [--command | --rubric <text> [--partly]] | copy <name> | edit <name> --rubric <text> | reset <name> | check [--json] | try <name> [--repo <owner/repo>] [--count <n>] [--dry-run] [--json]';
const say = (line: string) => console.log(escaped(line));

const builtInNames = () => new Set([...SCRIPT_SCORERS.map((s) => s.name), ...scorerFiles(scorerFolders(process.env, null)[0]!.folder, false).flatMap((s) => (s.scorer ? [s.scorer.name] : []))]);

// The estimated input tokens a judged scorer costs per finished task, from the last 10, and in a week of as many tasks as the last
// one, of repo alone where given; none for a command or a script, null where no task can be estimated.
function costsOf(shared: Shared) {
  const probe: Scorer = { name: '', description: '', labels: [], passingScore: 0, samplingRate: 100, rubric: '' };
  const tasks = [...lastTasks(shared, 10, undefined).values()].filter((t) => shared.configOf(t.repo).features.judge);
  const plan: Planned[] = [];
  let estimated = 0;
  for (const task of tasks) {
    const before = plan.length;
    score({ shared, task, only: probe, plan, log: () => {} });
    if (plan.length > before) estimated++;
  }
  const jobs = plan.filter((p) => p.tokens > 0);
  const transcripts = jobs.reduce((sum, p) => sum + p.tokens - promptTokens(probe), 0);
  // The tasks of a week that fall in the sample of their repository.
  const week = [...lastTasks(shared, Infinity, undefined, since('7d')).values()].map(({ repo }) => ({ repo, config: shared.configOf(repo) }));
  const weekOf = (repo: string | null) => week.reduce((sum, t) => sum + (t.config.features.judge && (repo === null || sameRepo(t.repo, repo)) ? t.config.scoring.sample / 100 : 0), 0);
  return (s: Scorer, repo: string | null) => {
    if (kindOf(s) !== 'rubric') return { tokensPerTask: 0, tokensPerWeek: 0 };
    if (!jobs.length) return { tokensPerTask: null, tokensPerWeek: null };
    const tokensPerTask = Math.round((transcripts + jobs.length * promptTokens(s)) / estimated);
    return { tokensPerTask, tokensPerWeek: Math.round(tokensPerTask * weekOf(repo) * (s.samplingRate / 100)) };
  };
}

// Every scorer of yours, the built-in ones and each watched project's, as the app's Checks tab reads them: whether it grades, and
// whether a switch here can change that (locked: its project's config, scoring.scorers or a scoring.off of its repos section decides for
// a repository's scorer). copyTokensPerWeek: what a copy of a built-in one costs, as the judge grades by the copy of a script too.
function checks() {
  const env = process.env, shared = sharedReads({ env }), costs = costsOf(shared);
  const user = shared.configOf(null).scoring;
  const builtIn = builtInNames();
  const row = (s: Scorer, from: string, project: string | null, on: boolean, locked: boolean) => ({ name: s.name, kind: kindOf(s), from, project, on, locked, replaces: from === 'yours' && builtIn.has(s.name), description: s.description, rubric: s.rubric, passingScore: s.passingScore, samplingRate: s.samplingRate, ...costs(s, project), copyTokensPerWeek: costs(asCopy(s), project).tokensPerWeek });
  const rows = scorersOf(env, null).map(({ scorer: s, from }) => row(s, from, null, (user.scorers?.includes(s.name) ?? true) && !user.off.includes(s.name), false));
  const problems: string[] = [];
  // The current folder's repository too, watched or not.
  const here = projectHere(), hereRepo = here === null ? undefined : originRepo(here);
  const clones = [...watchedClones().filter((c) => !hereRepo || !sameRepo(c.repo, hereRepo)), ...(here && hereRepo ? [{ repo: hereRepo, clone: here }] : [])];
  for (const { repo, clone } of clones) {
    try {
      const own = resolveConfig({ project: clone, repo, env }), { off, scorers } = shared.configOf(repo).scoring;
      const narrowed = own.sources['scoring'] === 'project' ? own.scoring.scorers : null;
      for (const { scorer: s, findings } of scorerFiles(projectFolder(clone, 'scorers'), true)) {
        if (!s) { problems.push(...findings.map((f) => `${repo}: ${f.message}`)); continue; }
        const left = [scorers, narrowed].some((list) => list && !list.includes(s.name));
        rows.push(row(s, 'repository', repo, !left && !off.includes(s.name), left || off.includes(s.name) !== user.off.includes(s.name)));
      }
    } catch (e) { problems.push(`${repo}: ${(e as Error).message}`); }
  }
  return { scorers: rows, off: user.off, only: user.scorers, problems };
}

function list(json: boolean) {
  if (json) return console.log(printableJson(checks(), 2));
  for (const { scorer: s, from } of scorersOf(process.env, projectHere())) say(`${s.name}  ${kindOf(s)}, ${from}${s.description ? `: ${s.description}` : ''}`);
}

// A JSON string is a YAML one.
const front = (name: string, description: string, labels: [string, number, string][], passingScore = 0.5, samplingRate = 100) => `---
schemaVersion: 1
name: ${JSON.stringify(name)}
description: ${JSON.stringify(description)}
scopeMode: task
labels:
${labels.map(([value, score, text]) => `  - value: ${JSON.stringify(value)}\n    score: ${score}\n    description: ${JSON.stringify(text)}\n`).join('')}passingScore: ${passingScore}
${samplingRate === 100 ? '' : `samplingRate: ${samplingRate}\n`}`;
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

const yourFolder = () => join(userFolder(process.env), 'scorers');

// A rubric scorer of one sentence: it passes where the sentence holds, and not where it holds only in part.
const sentenceFile = (name: string, sentence: string, partly: boolean) => `${front(name, sentence, [['passed', 1, 'It holds.'], ...(partly ? [['partly', 0.5, 'It holds only in part.'] as [string, number, string]] : []), ['failed', 0, 'It does not hold.']], 1)}---
Grade whether this holds for the run: ${sentence}
`;

// A built-in scorer as its copy grades: by the judge, a script's with its description as the rubric.
const asCopy = (s: Scorer): Scorer => ({ ...s, rubric: s.rubric || s.description });

// Writes your scorer of a built-in one's name, to change: it replaces that one until reset.
function copy(name: string) {
  const found = scorersOf(process.env, null).find((s) => s.scorer.name === name);
  if (found?.from !== 'built-in') throw new Error(`no built-in scorer named ${name} to copy`);
  const s = asCopy(found.scorer), folder = join(yourFolder(), name);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(join(folder, 'scorer.md'), `${front(name, s.description, s.labels.map((l) => [l.value, l.score, l.description]), s.passingScore, s.samplingRate)}---\n${s.rubric}\n`, { flag: 'wx' });
  say(`wrote ${join(folder, 'scorer.md')}`);
}

const yours = (name: string) => {
  const found = scorerFiles(yourFolder(), false).find((s) => s.scorer?.name === name);
  if (!found) throw new Error(`no scorer of yours is named ${name}`);
  return { file: found.file, scorer: found.scorer! };
};

function edit(name: string, rubric: string) {
  const { file, scorer } = yours(name);
  if (scorer.command) throw new Error(`${name} is a command scorer: edit ${file}`);
  const head = FRONT_MATTER.exec(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'))![0];
  const text = `${head.replace(/\n*$/, '\n')}${rubric.trim()}\n`;
  const [problem] = scorerOf(file, text).findings;
  if (problem) throw new Error(problem.message);
  // A write a crash cuts off must not break every scorer of the folder.
  writeFileAtomic(file, text);
  say(`wrote ${file}`);
}

// Moves your copy of a built-in scorer out of your scorers folder, so the built-in one grades again; its files are kept, as a
// folder without a scorer.md would refuse every scorer beside it.
function reset(name: string) {
  const { file } = yours(name);
  if (!builtInNames().has(name)) throw new Error(`${name} replaces no built-in scorer`);
  const kept = join(userFolder(process.env), 'scorers-removed', `${basename(dirname(file))}-${Date.now()}`);
  mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
  renameSync(dirname(file), kept);
  say(`moved your copy to ${kept}`);
}

function create(name: string, command: boolean, rubric: string | undefined, partly: boolean) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error('a scorer name is up to 64 lowercase letters, digits and -, and starts with a letter or digit');
  const scorers = yourFolder(), folder = join(scorers, name);
  const sentence = rubric?.replace(/\s+/g, ' ').trim();
  if (sentence !== undefined && (!sentence || command)) throw new Error(USAGE);
  // A new check never takes over a built-in one's name: copy is for that.
  if (sentence !== undefined && scorersOf(process.env, null).some((s) => s.scorer.name === name)) throw new Error(`a scorer is named ${name} already`);
  // Two of one name would refuse every scorer of the folder.
  const same = scorerFiles(scorers, false).find((s) => s.scorer?.name === name);
  if (same) throw new Error(`${same.file}: a scorer is named ${name} already`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // wx: a file of yours is never overwritten.
  writeFileSync(join(folder, 'scorer.md'), sentence !== undefined ? sentenceFile(name, sentence, partly) : command ? COMMAND(name) : RUBRIC(name), { flag: 'wx' });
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
function lastTasks({ events }: Shared, count: number, repo: string | undefined, from = '') {
  const tasks = new Map<string, { repo: string; n: number }>(), nameOf = taskNames(events);
  for (const e of events.toSorted((a, b) => b.at.localeCompare(a.at))) {
    const n = e.issue ?? e.pr;
    if (e.event !== 'ended' || e.at < from || !WORKERS.includes(e.kind) || continued(e.outcome) || n === null || (repo !== undefined && !sameRepo(e.repo, repo))) continue;
    const name = nameOf(e.repo, e.issue, e.pr)!;
    if (tasks.size < count && !tasks.has(name)) tasks.set(name, { repo: e.repo, n });
  }
  return tasks;
}

function attempt(name: string, count: number, dryRun: boolean, json: boolean, repo: string | undefined) {
  const project = repo === undefined ? projectHere() : watchedClones().find((c) => sameRepo(c.repo, repo))?.clone;
  if (project === undefined) throw new Error(`${repo}: the watcher has no clone of it`);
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
  const { values, positionals: [sub, name, ...more] } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' }, command: { type: 'boolean' }, rubric: { type: 'string' }, partly: { type: 'boolean' }, repo: { type: 'string' }, count: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const json = values.json ?? false;
  if (more.length) throw new Error(USAGE);
  if (sub === 'list' && !name) return list(json);
  if (sub === 'check' && !name) return check(json);
  if (sub === 'new' && name) return create(name, values.command ?? false, values.rubric, values.partly ?? false);
  if (sub === 'copy' && name) return copy(name);
  if (sub === 'edit' && name && values.rubric !== undefined) return edit(name, values.rubric);
  if (sub === 'reset' && name) return reset(name);
  const count = Number(values.count ?? 5);
  if (sub === 'try' && name && Number.isInteger(count) && count >= 1 && count <= 50) return attempt(name, count, values['dry-run'] ?? false, json, values.repo);
  throw new Error(USAGE);
}

try {
  main();
} catch (e) {
  // The message may quote a repository's scorer file.
  for (const line of (e as Error).message.split('\n')) console.error(escaped(line));
  process.exitCode = 1;
}
