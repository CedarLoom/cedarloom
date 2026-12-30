// cedarloom bench: runs and compares the bench suites. The plugin's bench prints its progress as it goes.
import { ENTRY } from '@cedarloom/watcher/queue';
import { scan, type Spec, Usage } from '../arguments.mts';
import { ccusage } from '../ccusage.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// bench's arguments: init; run [<suite>] [--task <t>]... [--config <c>]... [--grade <g>] [--effort <e>[,<e>]...] [--mode <m>] [--flow <f>] [--review <r>] [--set <s>]... [--k <n>] [--split <split>] [--risk <class>] [--compare <version>] [--best <n>] [--dry-run [--json]]; run --more <run> [--config <c>]... [--k <n>] [--dry-run [--json]]; add or remove <owner/repo#n> [--suite <name>]
// [--scope <scope>], add also [--dry-run] [--json]; list [--json]; suggest [--repo <owner/repo>] [--pick <n>] [--json]; today [<suite>] [--json]; report [<suite>]
// [--since <t>] [--by <factor>]; runs [--json]; show <run> [<try>] [--json]; use <run> [--json]; export <run> [--with-titles] [--dry-run]; compare <file or run>... [--json]; diff <started A> <started B> [--json]; stop; clean; screen [<suite>]; rescore [<suite>] [--missing] [--scorer <name>]. bench.mts checks the suite, the split, the version and the option values.
function bench(args: string[]): Bench {
  const [sub, issue] = args, rest = args.slice(1);
  const plain = { value: 'plain' } as const;
  // The options of rest, each once, and at most max names.
  const only = (spec: Spec, max = 0, usage = `bench ${sub}: not an argument here`) => { scan(rest, spec, usage, { max }); return { name: 'bench', args } as const; };
  if (sub === 'add' || sub === 'remove') {
    if (!issue || !ENTRY.test(issue)) throw new Usage(`not an issue as owner/repo#number: ${issue ?? '(none)'}`);
    scan(args.slice(2), { suite: plain, scope: plain, ...(sub === 'add' ? { 'dry-run': {}, json: {} } : {}) }, `bench ${sub}: not an argument here`);
    return { name: 'bench', args };
  }
  if (sub === 'stop' && issue !== undefined && !/^\d{17}$/.test(issue)) throw new Usage(`not a bench run as cedarloom bench runs lists it: ${issue}`);
  if (sub === 'stop') return only({}, 1, 'bench stop: not an argument here; bench stop [<run>]');
  if ((sub === 'init' || sub === 'clean') && args.length === 1) return { name: 'bench', args };
  if (sub === 'list' || sub === 'runs') return only({ json: {} });
  if (sub === 'show' || sub === 'export' || sub === 'use') {
    if (!issue || !/^\d{17}$/.test(issue)) throw new Usage(`not a bench run as cedarloom bench runs lists it: ${issue ?? '(none)'}`);
    if (sub === 'export') return only({ 'with-titles': {}, 'dry-run': {} }, 1, 'bench export: not an argument here; bench export <run> [--with-titles] [--dry-run]');
    if (sub === 'use') return only({ json: {} }, 1, 'bench use: not an argument here; bench use <run> [--json]');
    return only({ json: {} }, 2, 'bench show: not an argument here; bench show <run> [<try>] [--json]');
  }
  if (sub === 'diff') {
    const { positionals } = scan(rest, { json: {} }, 'bench diff: not an argument here; bench diff <started A> <started B> [--json]', { max: 2 });
    // A run by its id or the time it started, which gives the id in digits.
    if (positionals.length !== 2 || !positionals.every((run) => /^\d{17}$/.test(run.replace(/\D/g, '')))) throw new Usage('bench diff <started A> <started B> [--json]: give two runs as cedarloom bench runs lists them');
    return { name: 'bench', args };
  }
  if (sub === 'compare') {
    if (!scan(rest, { json: {} }, 'bench compare: not an argument here; bench compare <file or run>... [--json]', { max: 20, dash: true }).positionals.length) throw new Usage('bench compare <file or run>... [--json]: give at least two');
    return { name: 'bench', args };
  }
  if (sub === 'suggest') return only({ repo: plain, pick: plain, json: {} });
  if (sub === 'today') return only({ json: {} }, 1, 'bench today: not an argument here; bench today [<suite name or file>] [--json]');
  if (sub === 'rescore') return only({ missing: {}, scorer: plain, run: plain }, 1, 'bench rescore: not an argument here; bench rescore [<suite> | --run <run>] [--missing] [--scorer checks|findings|judge]');
  if (sub === 'screen') return only({}, 1, 'bench screen: not an argument here; bench screen [<suite name or file>]');
  if (sub === 'promote') return only({ json: {} }, 1, 'bench promote: not an argument here; bench promote [<suite name or file>] [--json]');
  if (sub === 'report') return only({ since: plain, latest: {}, by: plain }, 1, 'bench report: not an argument here; bench report [<suite>] [--since <number>m|h|d or a date] [--latest] [--by plugin|skill|mcp|model|account|inventory]');
  if (sub !== 'run') throw new Usage('bench init, bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>] | <JSON>]... [--grade <grade>] [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <id>] [--review <agent>:<model>[:<effort>]] [--set <key>=<JSON>]... [--k <n>] [--split dev|heldout|all] [--risk low|medium|high|critical] [--compare <version>] [--best <n>] [--dry-run [--json]], bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json], bench remove <owner/repo#n> [--suite <name>] [--scope user|project], bench list [--json], bench suggest [--repo <owner/repo>] [--pick <n>] [--json], bench today [<suite name or file>] [--json], bench run --again <run> [--dry-run [--json]], bench run --more <run> [--config <agent>:<model>[:<effort>] | <JSON>]... [--k <n>] [--dry-run [--json]], bench rescore [<suite> | --run <run>] [--missing] [--scorer checks|findings|judge], bench runs [--json], bench show <run> [<try>] [--json], bench diff <started A> <started B> [--json], bench use <run> [--json], bench export <run> [--with-titles] [--dry-run], bench compare <file or run>... [--json], bench stop [<run>], bench screen [<suite name or file>], bench promote [<suite name or file>] [--json], bench clean or bench report [<suite>] [--since <t>] [--latest] [--by plugin|skill|mcp|model|account|inventory]');
  // --task, --config and --set repeat; every other option once.
  const many = { value: 'plain', multiple: true } as const;
  const s = scan(rest, { task: many, config: many, set: many, review: plain, again: plain, more: plain, best: plain, split: plain, risk: plain, compare: plain, grade: plain, effort: plain, mode: plain, flow: plain, k: plain, 'dry-run': {}, json: {} },
    'bench run: not an argument here; --k takes 1 to 99, --task a task title or owner/repo#n, --config <agent>:<model>[:<effort>] or a configuration as JSON, --grade fast, standard or frontier', { max: 1 });
  if (s.has('k') && !/^[1-9]\d?$/.test(s.one('k') ?? '')) throw new Usage('bench run: --k takes 1 to 99');
  if (s.has('best') && !/^[1-9]\d?$/.test(s.one('best') ?? '')) throw new Usage('bench run: --best takes 1 to 99');
  if (s.has('json') && !s.has('dry-run')) throw new Usage('bench run --json prints the plan: give --dry-run with it');
  return { name: 'bench run', args: rest };
}

type Bench = { name: 'bench' | 'bench run'; args: string[] };
export default command({
  help: { order: 490, text: `  bench init                       write your default suite of this clone's repository: 12 tasks bench suggest --pick 12 picks, with
                                   the build role's first candidate of each agent that runs a worker in workerPermissionMode; prints
                                   the planned runs; refuses to replace one
  bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>] | <JSON>]... [--grade fast|standard|frontier]
            [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <id>] [--review <agent>:<model>[:<effort>]]
            [--set <key>=<JSON>]... [--k <n>] [--split dev|heldout|all]
            [--risk low|medium|high|critical] [--compare <version>] [--best <n>] [--dry-run [--json]]
                                   run each task of a suite (a suite name, as bench list names it, or a suite file; the first of
                                   bench.suites without one) in the split (dev), of one risk class with --risk, in each of its
                                   configurations k times (bench.k), graded by its checks, and print a matrix of tasks by
                                   configurations; --task runs only the named tasks (a title or owner/repo#n, any split, no --split), --config
                                   runs these configurations instead of the suite's, each as a suite file has it where given as JSON, --grade the grades rows of the suite's
                                   agents, --effort each listed effort on each agent that takes it; --mode replay runs each as one
                                   worker session, --mode flow as a flow run of --flow (builtin/implement-review without it), a flow
                                   that builds the task and files no ticket, through the flow runner, without a forge; --review
                                   names each one's reviewer, --set a setting each one's runs take instead of your config's; --dry-run prints the planned runs, with the tokens,
                                   cost and time earlier runs tell, and starts none, --json as JSON; --compare adds each Claude Code configuration pinned to a CedarLoom tag,
                                   branch, commit or pull/<n>; --best runs each once, then only the best n, by score then cost,
                                   until they have k tries; needs features.bench
  bench run --again <run> [--dry-run [--json]]
                                   run the suite, tasks, configurations and k of a bench run, as bench runs lists it, once more
  bench run --more <run> [--config <agent>:<model>[:<effort>] | <JSON>]... [--k <n>] [--dry-run [--json]]
                                   add k tries (1 without --k) of each task to an ended bench run, for all its configurations or those
                                   --config names; refused where a task, its checks or a setup changed since the run
  bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json]
                                   add a merged issue to a suite (default) as a task: its body, its Check: commands, its pull
                                   request's base and merge commits and test files, its kind and size; user (the default): your suite folder, project: .cedarloom/bench;
                                   --dry-run writes nothing; --json prints the suite file, the task and the reason bench suggest gives it
  bench remove <owner/repo#n> [--suite <name>] [--scope user|project]
                                   take a task out of a suite
  bench list [--json]              the suites of your and this repository's suite folders, with their tasks; --json: each with its scope
                                   and file
  bench suggest [--repo <owner/repo>] [--pick <n>] [--json]
                                   merged tasks of this clone's repository (or --repo) in the watcher's task log that bench add takes
                                   and no suite holds, several tries and low task scores first, each with why; --pick n picks a set
                                   of n, kinds and sizes in proportion, with each risk class where n allows; adds none
  bench rescore [<suite> | --run <run>] [--missing] [--scorer checks|findings|judge]
                                   grade the suite's retained runs (bench.retainTrials), or one bench run's alone, again by their checks, review and judge, with no
                                   worker run: where a scorer has no grade yet, and without --missing where its checks, review
                                   or judge changed since; a second call changes nothing; needs features.bench
  bench screen [<suite name or file>]
                                   list each task of the suite whose prompt does not state what its reference tests check; exits 1 with
                                   one; reads the reference files in this clone
  bench today [<suite name or file>] [--json]
                                   the configuration your config runs most of the suite's tasks in now, by their risk class, and what a
                                   try of each model, effort and task size took here before; --json also lists the models of your build
                                   role and grades that a bench can run
  bench runs [--json]              each bench run, the newest first: its state, configurations, solved tries, time, tokens and cost; and
                                   whether your models, flow or rules changed since the last one
  bench show <run> [<try>] [--json]
                                   one bench run: each configuration's measures with their likely range, the best of each, and its
                                   tries, and the best setup with the cheapest and fastest as good as it, none that failed in more than
                                   one try of ten, the setups no other beats and those clearly worse, up to which effort more paid off,
                                   and while it runs where each setup stands; with a try: its setup, score, checks, findings, changes
                                   and log
  bench use <run> [--json]         per risk class, the settings that make the run's winner the setup its tasks are built in: the model, also
                                   per issue size, the reviewer and the flow, where the run compared them, each now and then, and
                                   whether the data is thin; prints the config set commands, applies nothing
  bench export <run> [--with-titles] [--dry-run]
                                   print one bench run as JSON made to be shared and write it to cedarloom-bench-<run>.json here: setups,
                                   scores, time, tokens and cost, with no code, prompt, log, path, repository or account; tasks are
                                   numbers, or with --with-titles their titles in the suite; --dry-run writes no file
  bench compare <file or run>... [--json]
                                   exported files and your own runs side by side; says when their tasks differ, so that their numbers
                                   cannot be compared; - reads a JSON list of files from stdin
  bench diff <started A> <started B> [--json]
                                   what changed between two bench runs, per configuration they both ran: inventory, settings, models,
                                   flow or rules file, plugin and CLI versions, and each measure's change on the tasks both ran, with
                                   its paired 95% interval; a run by its id or the time it started
  bench stop [<run>]               stop the running bench run, with a run only that one; its finished tries stay
  bench clean                      remove the kept trials (bench.retainTrials) last written more than 14 days ago
  bench report [<suite>] [--since <t>] [--latest] [--by plugin|skill|mcp|model|account|inventory]
                                   each configuration's quality, reliability, stability, time, cost, independence and scope in
                                   bench.jsonl per risk class, size and language, with its 95% interval clustered by task, and the
                                   paired difference of two solve rates on the same tasks (--since: m, h, d or a date; --latest:
                                   each suite's newest suite run per repository alone); --by splits the solve rate and the tokens, time
                                   and cost per solved task by what was active in each run (plugin, skill, mcp: by its inventory)
  bench promote [<suite>] [--json]
                                   per risk class of the suite's held-out runs: each configuration's solve rate with its 95%
                                   interval, tokens and minutes per solved task, the cheapest one not significantly worse than the
                                   best, or what would decide it, and the models.build and models.review changes it suggests; applies nothing` },
  parse: bench,
  run: (c) => forward(pluginScript('packages/bench/src/bench.mts'), c.name === 'bench run' ? ['run', ...c.args, `--ccusage=${ccusage()}`] : c.args),
});
