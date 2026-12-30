#!/usr/bin/env node
// The bench (docs/plugins/bench.md#bench): runs each task of a suite in each of its configurations k times, each run a headless worker in a
// new clone of the repository at the task's commit, grades a run by the task's checks, appends one line per run to bench.jsonl in the
// CedarLoom state folder and prints a matrix of tasks by configurations. A configuration may pin the CedarLoom version its workers run;
// --compare adds each Claude Code configuration pinned to one. It runs only with features.bench on: it spends usage. The bench key of the user and
// local config gives the suite run runs without one (the first of bench.suites), its k, and bench.maxTokens, the tokens one run may
// spend. init writes the user's default suite from the tasks suggest picks for the clone's repository. add, remove and list manage
// the suites of the user and project suite folders; suggest lists merged tasks of one repository in the watcher's task log that add
// would take and no suite holds, ranked, or picks a representative set, and writes nothing. add refuses a task whose prompt does not
// state what its reference tests check, and screen lists such tasks of a suite. report gives each measure of each configuration, its solve
// rate with its 95% interval, and paired differences, per risk class from bench.jsonl. runs lists the bench runs, show gives one of them or one of
// its tries in full, use names the settings that make a run's winners the ones tasks are built in, today the configuration a suite's tasks run in now and what a try of a model took before, export writes one as a file that may be shared, compare shows such files side by side, diff what changed between two runs, report --by splits the runs by what was active, and stop ends the running one and keeps its finished tries. --ccusage names the script that prices the runs.
// Usage: node bench.mts init
//        node bench.mts run [<suite name or file>] [--task <title>]... [--config <agent>:<model>[:<effort>] | <JSON>]... [--grade fast|standard|frontier]
//          [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <id>] [--review <agent>:<model>[:<effort>]] [--set <key>=<JSON>]...
//          [--k <n>] [--split dev|heldout|all] [--risk low|medium|high|critical] [--compare <version>] [--best <n>] [--ccusage <file>] [--dry-run --json]
//        node bench.mts run --more <run> [--config <agent>:<model>[:<effort>] | <JSON>]... [--k <n>] [--ccusage <file>] [--dry-run --json]
//        node bench.mts run --again <run> [--dry-run --json]
//        node bench.mts add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json]
//        node bench.mts remove <owner/repo#n> [--suite <name>] [--scope user|project]
//        node bench.mts list [--json]
//        node bench.mts suggest [--repo <owner/repo>] [--pick <n>] [--json]
//        node bench.mts screen [<suite name or file>]
//        node bench.mts promote [<suite name or file>] [--json]
//        node bench.mts today [<suite name or file>] [--json]
//        node bench.mts runs [--json]
//        node bench.mts show <run> [<try>] [--json]
//        node bench.mts diff <started A> <started B> [--json]
//        node bench.mts use <run> [--json]
//        node bench.mts export <run> [--with-titles] [--dry-run]
//        node bench.mts compare <file or run>... [--json]   (- : a JSON list of files on stdin)
//        node bench.mts stop [<run>]
//        node bench.mts report [<suite>] [--since <n>m|h|d | <date>] [--latest]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { git } from '@cedarloom/providers/session/worker';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { escaped } from '@cedarloom/shared/child';
import { ENTRY } from '@cedarloom/watcher/queue';
import { since as sinceOf } from '@cedarloom/watcher/tasks';
import { originRepo, resolveConfig, SUITE_NAME } from '@cedarloom/config/config';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { withLockAsync } from '@cedarloom/shared/lock';
import { sameRepo } from '@cedarloom/shared/repository';
import { ownerTryScore } from '@cedarloom/monitor/owner-scores';
import { stateFolder } from '@cedarloom/shared/state';
import { benchLines, changes, counts, currentModel, labelOf, MARGIN, type Run, type Scorer, SCORERS } from '@cedarloom/watcher/bench-lines';
import { ofSplit, sameConfiguration, type Split, SPLITS, type Suite, suiteDoc, suiteOf } from '@cedarloom/watcher/bench-suite';
import { diffLines, diffOf } from './diff.mts';
import { BY, type By, factorLines } from './factors.mts';
import { compareLines, comparisonOf, exportOf, readBenchFile, readStdinFiles } from './export.mts';
import { clean, gapLines, rescore } from './grade.mts';
import { planned, recordedRun, runsLines, runsOf, showLines, showRun, showTry, stop, tryLines } from './records.mts';
import { type Current, details, estimateOf, heldRuns, keptLines, matrix, promote, promoteLines, reportLines, type Role, shown, stepReport } from './report.mts';
import { readied, runSuite, userDoc } from './run.mts';
import { configOf, todayFor, todayLines, todayOf, useLines, useOf } from './today.mts';
import { addTask, BENCH_OFF, clone, compared, hasSuite, init, listSuites, namedSuite, ofRisk, plan, removeTask, type Scope, SCOPES, suggest, recordedSetups, suggestions, suggestLines, suites, withPicks } from './suite.mts';

const USAGE = 'usage: node bench.mts run [<suite name or file>] [--task <title>]... [--config <agent>:<model>[:<effort>] | <JSON>]... [--grade fast|standard|frontier] [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <id>] [--review <agent>:<model>[:<effort>]] [--set <key>=<JSON>]... [--k <n>] [--split dev|heldout|all] [--risk low|medium|high|critical] [--compare <version>] [--best <n>] [--ccusage <file>] [--dry-run --json], run --more <run> [--config <agent>:<model>[:<effort>] | <JSON>]... [--k <n>] [--dry-run --json], run --again <run> [--dry-run --json], add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json], remove <owner/repo#n> [--suite <name>] [--scope user|project], init, list [--json], suggest [--repo <owner/repo>] [--pick <n>] [--json], rescore [<suite> | --run <run>] [--missing] [--scorer checks|findings|judge], screen [<suite name or file>], promote [<suite name or file>] [--json], today [<suite name or file>] [--json], runs [--json], show <run> [<try>] [--json], use <run> [--json], export <run> [--with-titles] [--dry-run], compare <file or run>... [--json], diff <started A> <started B> [--json], stop [<run>], clean or report [<suite>] [--since <time>] [--latest] [--by plugin|skill|mcp|model|account|inventory]';
// The options each command takes.
const TAKES: Record<string, string[]> = { run: ['again', 'more', 'best', 'k', 'split', 'compare', 'risk', 'task', 'config', 'grade', 'effort', 'mode', 'flow', 'review', 'set', 'ccusage', 'dry-run', 'json'], runs: ['json'], show: ['json'], export: ['with-titles', 'dry-run'], compare: ['json'], stop: [], rescore: ['missing', 'scorer', 'run'], clean: [], screen: [], promote: ['json'], add: ['suite', 'scope', 'dry-run', 'json'], remove: ['suite', 'scope'], init: [], list: ['json'], suggest: ['repo', 'pick', 'json'], today: ['json'], use: ['json'], report: ['since', 'latest', 'by'], diff: ['json'] };

const owner = ownerTryScore();
const RUN_ID = /^\d{17}$/;

type Estimate = ReturnType<typeof estimateOf>;
const sumOf = (all: Estimate[]): Estimate => all.reduce((a, b) => ({ tokens: a.tokens + b.tokens, usd: a.usd === null || b.usd === null ? null : a.usd + b.usd, ms: a.ms + b.ms, unestimated: [...new Set([...a.unestimated, ...b.unestimated])] }), { tokens: 0, usd: 0, ms: 0, unestimated: [] });

// The estimate of a run of suite with k runs each, in its two stages with best: which setups go on is open, so the second takes the
// best costliest ones, the most it would likely take.
function stagesOf(suite: Suite, k: number, best: number | undefined, runs: Run[], repo: string | null): { runs: number; estimate: Estimate }[] {
  const each = suite.tasks.length * suite.configurations.length;
  if (best === undefined) return [{ runs: each * k, estimate: estimateOf(suite, k, runs, repo) }];
  const costliest = suite.configurations.map((c) => estimateOf({ ...suite, configurations: [c] }, k - 1, runs, repo)).filter((e) => !e.unestimated.length).toSorted((a, b) => b.tokens - a.tokens);
  return [{ runs: each, estimate: estimateOf(suite, 1, runs, repo) }, { runs: suite.tasks.length * Math.min(best, suite.configurations.length) * (k - 1), estimate: sumOf(costliest.slice(0, best)) }];
}
const guessOf = ({ tokens, usd, ms }: Estimate) => `about ${tokens} tokens, ${shown(usd, 'usd')} and ${shown(ms, 'ms')}`;

// The suite a command names, of the suite folders or a file, else the first of bench.suites.
function suiteAt(given: string | undefined, config: ReturnType<typeof resolveConfig>) {
  const named = given === undefined || SUITE_NAME.test(given);
  const file = named ? namedSuite(given ?? config.bench.suites[0]!) : resolve(given);
  return { file, suite: suiteOf(named ? suiteDoc(file) : JSON.parse(readFileSync(file, 'utf8')), file) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { k: { type: 'string' }, again: { type: 'string' }, more: { type: 'string' }, best: { type: 'string' }, run: { type: 'string' }, task: { type: 'string', multiple: true }, config: { type: 'string', multiple: true }, grade: { type: 'string' }, effort: { type: 'string' }, mode: { type: 'string' }, flow: { type: 'string' }, review: { type: 'string' }, set: { type: 'string', multiple: true }, ccusage: { type: 'string' }, split: { type: 'string' }, compare: { type: 'string' }, risk: { type: 'string' }, missing: { type: 'boolean' }, scorer: { type: 'string' }, suite: { type: 'string' }, scope: { type: 'string' }, since: { type: 'string' }, latest: { type: 'boolean' }, repo: { type: 'string' }, pick: { type: 'string' }, json: { type: 'boolean' }, 'with-titles': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, by: { type: 'string' } } });
  const [command = '', given, ...more] = positionals, extra = command === 'show' || command === 'diff' ? more.slice(1) : command === 'compare' ? [] : more;
  const options = (Object.keys(values) as (keyof typeof values)[]).filter((k) => values[k] !== undefined);
  if (!Object.hasOwn(TAKES, command) || extra.length || options.some((o) => !TAKES[command]!.includes(o))) throw new Error(USAGE);
  if (command === 'add' || command === 'remove') {
    const [repo = '', n = ''] = (given ?? '').split('#');
    const suite = values.suite ?? 'default';
    const scope = (values.scope ?? 'user') as Scope;
    if (!REPO_NAME.test(repo) || !/^[1-9]\d{0,9}$/.test(n)) throw new Error(USAGE);
    if (!SUITE_NAME.test(suite)) throw new Error(`--suite takes a name of letters, digits, - and _, not ${escaped(suite)}`);
    if (!SCOPES.includes(scope)) throw new Error(`--scope takes user or project, not ${escaped(scope)}`);
    console.log(command === 'add' ? addTask(given!, suite, scope, { dryRun: values['dry-run'] === true, json: values.json === true }) : removeTask(given!, suite, scope));
    return;
  }
  if (command === 'runs' || command === 'stop') {
    if (command === 'runs' && given !== undefined) throw new Error(USAGE);
    if (command === 'stop') console.log(stop(process.env, given));
    else { const runs = runsOf(process.env); console.log(values.json ? JSON.stringify(runs, null, 2) : runsLines(runs).join('\n')); }
    return;
  }
  if (command === 'show') {
    const n = more[0];
    if (given === undefined || (n !== undefined && !/^[1-9]\d{0,5}$/.test(n))) throw new Error(USAGE);
    if (n === undefined) { const run = showRun(process.env, given, owner, todayOf(configOf(recordedRun(process.env, given).summary.repo))); console.log(values.json ? JSON.stringify(run, null, 2) : showLines(run).join('\n')); return; }
    const one = showTry(process.env, given, Number(n), owner);
    console.log(values.json ? JSON.stringify(one, null, 2) : tryLines(one).join('\n'));
    return;
  }
  if (command === 'diff') {
    if (given === undefined || more[0] === undefined) throw new Error(USAGE);
    const found = diffOf(process.env, given, more[0]);
    console.log(values.json ? JSON.stringify(found, null, 2) : diffLines(found).join('\n'));
    return;
  }
  if (command === 'use') {
    if (given === undefined) throw new Error(USAGE);
    const { summary, lines } = recordedRun(process.env, given), repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
    if (summary.repo !== null && !sameRepo(summary.repo, originRepo(repo))) throw new Error(`the bench run ${given} is one of ${escaped(summary.repo)}: run this in its clone`);
    if (summary.state === 'running') throw new Error(`the bench run ${given} still runs: use its result once it ended`);
    const use = useOf(given, lines, resolveConfig({ project: repo }));
    console.log(values.json ? JSON.stringify(use, null, 2) : useLines(use).join('\n'));
    return;
  }
  if (command === 'today') {
    const top = git(process.cwd(), 'rev-parse', '--show-toplevel'), config = resolveConfig({ project: top });
    // Without a name and before the first suite exists, the config still gives its setups and models.
    const first = config.bench.suites[0]!;
    const suite = given === undefined && !hasSuite(first) ? { name: first, tasks: [] } : suiteAt(given, config).suite;
    const now = todayFor(config, suite, benchLines(process.env), originRepo(top) ?? null);
    console.log(values.json ? JSON.stringify(now, null, 2) : todayLines(now).join('\n'));
    return;
  }
  if (command === 'export') {
    if (given === undefined) throw new Error(USAGE);
    const run = exportOf(process.env, given, owner, values['with-titles']), text = `${JSON.stringify(run, null, 2)}\n`, file = `cedarloom-bench-${given}.json`;
    process.stdout.write(text);
    const titles = run.tasks.flatMap((t) => t.title ?? []);
    if (titles.length) console.error(['titles can hold names of people, customers, repositories or machines: read these before you share the file', ...titles.map((title) => `  ${title}`)].join('\n'));
    const numbered = run.tasks.filter((t) => t.title === null).length;
    if (values['with-titles'] && numbered) console.error(`tasks left as numbers, as their title may name a repository, a path or an address: ${numbered}`);
    if (values['dry-run']) return;
    writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
    console.error(`wrote the above to ${resolve(file)}`);
    return;
  }
  if (command === 'compare') {
    const names = given === undefined ? [] : [given, ...more];
    if (names.filter((name) => name === '-').length > 1) throw new Error(USAGE);
    const files = names.flatMap((name) => (name === '-' ? readStdinFiles() : [{ name, file: RUN_ID.test(name) ? exportOf(process.env, name, owner) : readBenchFile(name) }]));
    if (files.length < 2) throw new Error('bench compare takes at least two files or runs');
    const comparison = comparisonOf(files);
    console.log(values.json ? JSON.stringify(comparison, null, 2) : compareLines(comparison).join('\n'));
    return;
  }
  if (command === 'rescore') {
    const scorer = values.scorer as Scorer | undefined;
    if (scorer !== undefined && !SCORERS.includes(scorer)) throw new Error(`--scorer takes ${SCORERS.join(' or ')}, not ${escaped(scorer)}`);
    const repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
    const config = resolveConfig({ project: repo });
    if (!config.features.bench) throw new Error(BENCH_OFF);
    if (values.run !== undefined && given !== undefined) throw new Error('--run names the bench run, and it its suite: give no suite with it');
    const of = values.run === undefined ? undefined : planned(process.env, values.run, originRepo(repo)), name = of?.suite ?? given;
    const { suite } = suiteAt(name, config);
    const folder = stateFolder(process.env);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    // Two at once would grade the same tries twice, and the second would write over the grades of the first.
    console.log(`${await withLockAsync(join(folder, 'bench-rescore.lock'), () => rescore(suite, { repo, ...(of === undefined ? {} : { started: of.started }), missing: values.missing === true, ...(scorer === undefined ? {} : { scorers: [scorer] }) }))} runs graded again`);
    return;
  }
  if (command === 'screen') {
    const config = resolveConfig({ project: git(process.cwd(), 'rev-parse', '--show-toplevel') });
    const { suite } = suiteAt(given, config);
    const lines = gapLines(suite, process.env);
    console.log(lines.length ? lines.join('\n') : `${suite.name}: each prompt states what its reference tests check`);
    if (lines.length) process.exitCode = 1;
    return;
  }
  if (command === 'promote') {
    const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
    const config = resolveConfig({ project: top });
    const { suite } = suiteAt(given, config);
    const later = ['owner', 'local', 'project'];
    // A role's current candidates: build's, and the first candidate of each reviewer that has candidates; held as Current says.
    const current = (risk: Exclude<Risk, 'unknown'>, role: Role): Current => {
      const level = role === 'build' ? [config.models.levels.build[risk]] : config.models.levels.review[risk];
      const candidates = level.flatMap((r) => ('candidates' in r ? (role === 'build' ? r.candidates : r.candidates.slice(0, 1)) : []));
      const more = role === 'review' && (level.length !== 1 || level.some((r) => !('candidates' in r) || r.candidates.length !== 1));
      const held = level.some((r) => later.includes(r.layer) || r.shadowed === true) ? 'layer' : level.some((r) => r.layer === 'user' && r.byRisk !== true) ? 'flat' : null;
      return { candidates, held, ...(more ? { more: true as const } : {}), ...(role === 'build' && level.some((r) => 'sized' in r) ? { sized: true as const } : {}) };
    };
    const all = benchLines(process.env);
    const repo = originRepo(top) ?? null;
    const counted = heldRuns(all, suite, repo).filter(counts);
    const left = counted.length - currentModel(counted).length;
    if (left) console.error(`held-out runs of ${suite.name} left out as on an earlier model of their alias, or older than models were recorded: ${left}`);
    const classes = promote(all, suite, repo, current);
    console.log(values.json ? JSON.stringify({ suite: suite.name, margin: MARGIN, classes }, null, 2) : classes.length ? promoteLines(classes).join('\n') : `no held-out run of the suite ${suite.name} in ${join(stateFolder(), 'bench.jsonl')}`);
    return;
  }
  if (command === 'clean') {
    if (given !== undefined) throw new Error(USAGE);
    console.log(`${clean(process.env)} kept trials removed`);
    return;
  }
  if (command === 'report') {
    const since = values.since === undefined ? undefined : sinceOf(values.since);
    const all = benchLines(process.env);
    // --latest: each suite's newest suite run alone, per repository (a line without one: that of its title's owner/repo#n), its lines
    // sharing its started time; a line without started belongs to none.
    const runOf = (r: Run) => JSON.stringify([(r.repo ?? ENTRY.exec(r.task)?.[1])?.toLowerCase() ?? null, r.suite]);
    const newest = new Map<string, string>();
    for (const r of all) if (typeof r.started === 'string' && r.started > (newest.get(runOf(r)) ?? '')) newest.set(runOf(r), r.started);
    const runs = values.latest ? all.filter((r) => typeof r.started === 'string' && r.started === newest.get(runOf(r))) : all;
    const taken = runs.filter((r) => (given === undefined || r.suite === given) && (since === undefined || r.at >= since));
    if (values.by !== undefined) {
      if (!(BY as readonly string[]).includes(values.by)) throw new Error(`--by takes ${BY.join(', ')}, not ${escaped(values.by)}`);
      const rows = factorLines(values.by as By, taken);
      console.log(rows.length ? rows.join('\n') : 'no run counts');
      return;
    }
    const table = reportLines(taken, owner), after = keptLines(runs, process.env, given, since), changed = changes(taken);
    const steps = stepReport(runs, given, since);
    const lines = [...table, ...(steps.length ? ['', ...steps, ''] : []), ...changed, ...after];
    console.log(lines.length ? lines.join('\n') : `no run in ${join(stateFolder(), 'bench.jsonl')}${given === undefined ? '' : ` of the suite ${escaped(given)}`}${values.since === undefined ? '' : ` since ${escaped(values.since)}`}`);
    return;
  }
  if (command === 'suggest') {
    if (given !== undefined) throw new Error(USAGE);
    if (values.repo !== undefined && !REPO_NAME.test(values.repo)) throw new Error(`--repo takes owner/repo, not ${escaped(values.repo)}`);
    if (values.pick !== undefined && !/^[1-9]\d{0,2}$/.test(values.pick)) throw new Error(`--pick takes 1 to 999, not ${escaped(values.pick)}`);
    const repo = values.repo ?? clone().repo;
    const rows = suggest(repo, values.pick === undefined ? undefined : Number(values.pick));
    console.log(values.json ? JSON.stringify(suggestions(rows), null, 2) : suggestLines(rows, repo).join('\n'));
    return;
  }
  if (command === 'init') {
    if (given !== undefined) throw new Error(USAGE);
    console.log(init().join('\n'));
    return;
  }
  if (command === 'list') {
    if (given !== undefined) throw new Error(USAGE);
    if (values.json) {
      const listed = suites();
      const ran = recordedSetups();
      console.log(JSON.stringify(listed.map((l) => ('suite' in l ? { scope: l.scope, file: l.file, ...l.suite, tasks: l.suite.tasks.map((t) => ({ ...t, ran: ran.get(t.title.toLowerCase()) ?? null })) } : l)), null, 2));
      if (listed.some((l) => 'error' in l)) process.exitCode = 1;
      return;
    }
    const { lines, refused } = listSuites();
    console.log(lines.join('\n'));
    if (refused) process.exitCode = 1;
    return;
  }
  if ([values.k, values.best].some((n) => n !== undefined && !/^[1-9]\d?$/.test(n))) throw new Error(USAGE);
  if (values.again !== undefined && (given !== undefined || options.some((o) => !['again', 'ccusage', 'dry-run', 'json'].includes(o)))) throw new Error('--again takes the suite, the tasks, the configurations and k of that bench run: give none with it');
  if (values.more !== undefined && (given !== undefined || options.some((o) => !['more', 'config', 'k', 'ccusage', 'dry-run', 'json'].includes(o)))) throw new Error('--more adds tries to that bench run: give only --config and --k with it');
  const repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
  const past = values.again ?? values.more;
  const of = past === undefined ? undefined : planned(process.env, past, originRepo(repo));
  if (values.more !== undefined) {
    const { state, tries } = recordedRun(process.env, values.more).summary;
    if (state === 'running' || !tries) throw new Error(`the bench run ${values.more} ${tries ? 'still runs' : 'has no try'}: --more adds to an ended run with tries`);
  }
  // Picked tasks come from the whole suite, whatever their split.
  if (values.task?.length && values.split !== undefined) throw new Error('--task picks tasks of any split: give no --split with it');
  const split = (values.split ?? (values.task?.length || of ? 'all' : 'dev')) as Split;
  if (!SPLITS.includes(split)) throw new Error(`--split takes ${SPLITS.join(', ')}, not ${escaped(split)}`);
  const config = resolveConfig({ project: repo });
  if (!config.features.bench) throw new Error(BENCH_OFF);
  // With --more, k counts the tries it adds to each.
  const k = values.more !== undefined ? Number(values.k ?? 1) : of?.k ?? (values.k === undefined ? config.bench.k : Number(values.k));
  const best = values.more !== undefined ? of!.best : of?.best ?? (values.best === undefined ? undefined : Number(values.best));
  const stagedBest = values.more === undefined ? best : undefined;
  if (stagedBest !== undefined && k < 2) throw new Error('--best runs the best again until they have --k tries: give --k 2 or more');
  // A suite name names a suite of the suite folders, the first of bench.suites without one; anything else is a file's path from the
  // current folder.
  const { file, suite: whole } = suiteAt(of?.suite ?? given, config);
  const risk = values.risk as Risk | undefined;
  if (risk !== undefined && !RISKS.includes(risk)) throw new Error(`--risk takes ${RISKS.join(', ')}, not ${escaped(risk)}`);
  const picks = { tasks: of?.cells.map((c) => c.task) ?? values.task, configs: values.config, grade: values.grade, efforts: values.effort?.split(','), mode: values.mode, flow: values.flow, review: values.review, set: values.set };
  const recordedSuite = of === undefined ? whole : { ...whole, configurations: of.cells.map((c) => c.configuration) };
  let all = withPicks(recordedSuite, picks, config.grades);
  // Added tries go to the run's own setups, as it recorded them.
  if (values.more !== undefined) all = { ...all, configurations: all.configurations.map((c) => {
    const own = of!.cells.find((o) => sameConfiguration(o.configuration, c));
    if (own === undefined) throw new Error(`the bench run ${values.more} has no configuration ${escaped(labelOf(c))}`);
    return own.configuration;
  }) };
  const read = risk === undefined ? ofSplit(all, split) : ofRisk(ofSplit(all, split), risk);
  if (!read.tasks.length) throw new Error(`${file}: no task of the ${split} split${risk === undefined ? '' : ` and the ${risk} risk class`}; bench run --split all runs every task, and a task takes its class from its risk: tag, else its suite's risk`);
  const suite = values.compare === undefined ? read : compared(read, values.compare);
  readied(suite, repo, process.env, userDoc(config));
  const each = values.more !== undefined ? `${k} more runs each` : stagedBest === undefined ? `${k} runs each` : `1 run each, then the best ${stagedBest} up to ${k}`;
  const stages = stagesOf(suite, k, stagedBest, benchLines(process.env), originRepo(repo) ?? null);
  const total = stages.reduce((n, s) => n + s.runs, 0);
  const planLine = plan(suite, k, config.bench.maxTokens, each, total);
  if (values['dry-run']) {
    const estimate = sumOf(stages.map((s) => s.estimate));
    // Without any earlier run, the dollars are unknown, not none.
    if (estimate.unestimated.length === suite.configurations.length) estimate.usd = null;
    const would = { suite: suite.name, tasks: suite.tasks.map((t) => t.title), configurations: suite.configurations.map(labelOf), k, runs: total, estimate, ...(stagedBest === undefined ? {} : { best: stagedBest, stages }) };
    const none = estimate.unestimated.length;
    const guess = none === suite.configurations.length ? 'no token estimate: no configuration ran this suite here before' : `${stagedBest === undefined ? guessOf(estimate) : `first stage ${guessOf(stages[0]!.estimate)}, second at most ${guessOf(stages[1]!.estimate)}`}${none ? `, ${none} configuration${none === 1 ? '' : 's'} with no earlier run left out` : ''}`;
    console.log(values.json ? JSON.stringify(would, null, 2) : `${planLine}; ${guess}`);
    return;
  }
  if (values.json) throw new Error('bench run --json prints the plan: give --dry-run with it');
  console.error(`${planLine}; split ${split}${risk === undefined ? '' : `, risk ${risk}`}`);
  const { runs, stopped, refused } = await runSuite(suite, { repo, k, ...(best === undefined ? {} : { best }), ...(values.more === undefined ? {} : { more: { started: of!.started, cells: of!.cells, add: k } }), maxTokens: config.bench.maxTokens, ccusage: values.ccusage ?? '' });
  // A run that got more tries is shown with all of its tries, in all of its setups.
  const tried = values.more === undefined ? suite : { ...suite, configurations: withPicks(recordedSuite, {}, config.grades).configurations };
  const lines = values.more === undefined ? runs : benchLines(process.env).filter((r) => r.started === of!.started);
  console.log([matrix(tried, split, lines, refused), '', ...details(tried, lines, refused)].join('\n'));
  if (stopped !== null) throw new Error(`the bench stopped: ${stopped}`);
  if (!runs.some(counts)) throw new Error('the bench measured nothing: none of its runs counts');
}

if (import.meta.main) {
  try {
    await main();
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
