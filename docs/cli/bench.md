# cedarloom bench

## `cedarloom bench init`

The bench's first step, in a clone: runs the plugin's `bench.mts`, which writes your `default` suite of the clone's repository, 12 tasks `bench suggest --pick 12` picks, with the build role's candidate of each agent that runs a worker in `workerPermissionMode`.

- It prints each task's checks, the runs `bench run` plans and, while `features.bench` is off, the command that turns it on; it never turns it on.
- It refuses to replace your `default` suite ([Bench](../plugins/bench.md#bench)).

## `cedarloom bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>] | <JSON>]... [--grade fast|standard|frontier] [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <id>] [--review <agent>:<model>[:<effort>]] [--set <key>=<JSON>]... [--k <n>] [--split dev|heldout|all] [--risk low|medium|high|critical] [--compare <version>] [--best <n>] [--dry-run [--json]]`

Runs the plugin's `bench.mts` in the current repository: each task of the suite (a suite name, the repository's suite of that name, else yours; a suite file; the first of `bench.suites` without one) in the split, `dev` by default (the tasks without `split:heldout`; `heldout`: the held-out tasks; `all`: every task) and, with `--risk`, of that risk class (a task's tag `risk:<class>`, else the suite's `risk`; a task without either is left out), in each of its configurations `k` times (`bench.k` by default), and with `--compare` also each Claude Code configuration pinned to that CedarLoom tag, branch, commit or `pull/<n>`, each run a Claude Code, Codex or Antigravity worker in a new clone at the task's commit, stopped unsolved at the suite's or its configuration's token cap and graded by the task's checks.

- `--task` (repeatable) runs only the named tasks: a task's title, an `owner/repo#n` one in any case, whatever its split. It refuses a name the suite lacks, and `--split` beside it.
- `--config` (repeatable) runs these configurations in place of the suite's, each as `agent:model[:effort]` or, with its flow, reviewer, settings or token cap, as the JSON object a suite file holds; `--grade` runs, for each agent of the suite's configurations, the model and effort `grades` names for that grade. Give one of them. `--effort` takes one effort or a comma list (`--effort medium,high`) and runs each configuration in each listed effort its agent takes, so two models and two efforts plan four configurations; an effort no configuration takes is refused. Each configuration is checked as a worker takes it.
- `--mode replay` runs each configuration as one worker session; `--mode flow` runs each as a flow run of `--flow` (`builtin/implement-review`; without it, the configuration's own flow, else `builtin/implement-review`) through the watcher's flow runner, with no forge ([Bench](../plugins/bench.md)). `--flow` takes any flow that builds the task, yours too; a flow chain and a flow that files tickets are refused. Without `--mode`, a configuration with a `flow` field runs as a flow run.
- `--review <agent>:<model>[:<effort>]` makes that model the one reviewer of each configuration. `--set <key>=<JSON>` (repeatable) runs each configuration with that setting in place of your config's, as `--set flow.gates.fixRounds=1`; your config file stays as it is ([Settings of a configuration](../plugins/bench.md#settings-of-a-configuration)).
- `--best <n>` runs each task once in each configuration, then only the best `n` again until they have `k` tries, which must be 2 or more ([Stages](../plugins/bench.md#stages-and-more-tries)). `--dry-run` gives the cost of both stages, the second as the most it would likely take: that of the `n` costliest configurations. With `--json` it adds `best` and `stages`, each stage's `runs` and `estimate`.
- `--dry-run` prints the planned runs and starts none; with `--json` it prints `{ "suite", "tasks", "configurations", "k", "runs", "estimate" }`, where `estimate` holds, from the median of each configuration's earlier error-free, uncontaminated runs of the suite in the same repository times its planned runs, `tokens`, `usd` (`null` where a run has no price) and `ms` (the runs one after another), and `unestimated`, the configurations with no earlier run.
- Before the first run it refuses a suite with a task whose checks pass at its start or fail at its merge.
- It appends each run to `bench.jsonl` and prints a matrix of tasks by configurations, then each cell's pass@k, pass^k, tokens per solved task by agent and account, and wall time ([Bench](../plugins/bench.md#bench)).
- It starts no run once its runs have spent `bench.maxTokens`.
- It needs `features.bench`, off by default, as it spends your usage ([Config](../watcher/config.md#keys)).

## `cedarloom bench run --again <run> [--dry-run [--json]]`

Runs the suite, tasks, configurations and `k` of a recorded bench run once more, as a new bench run, in the current repository, which must be the run's. It takes the run's id, as `bench runs` lists it, and none of the options above but `--dry-run`. It refuses a task the suite no longer holds. A run with `--best` is run again with it; after `--more`, `k` is the most tries any of its configurations has.

## `cedarloom bench run --more <run> [--config <agent>:<model>[:<effort>] | <JSON>]... [--k <n>] [--dry-run [--json]]`

Adds `--k` tries (1 without it) of each task to an ended bench run, for all its configurations or those `--config` names, in the current repository, which must be the run's ([More tries](../plugins/bench.md#stages-and-more-tries)). It needs `features.bench`, keeps `bench.maxTokens` and runs while no other bench run does. It refuses, with the reason, where a task, its checks or a setup changed since the run.

## `cedarloom bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json]`

Runs the plugin's `bench.mts`, which reads the issue with `gh` and adds it to the suite (`default` unless named) as a task: its repository, its body as the prompt, the `Check:` commands of its Done when items as the checks, the base commit of the merged pull request that closes it as the start, its merge commit as the merge, its test files as the files that grade a run, and its kind, size, language, risk class (from its risk label; an issue without one is refused) and split as tags: one task in three, chosen by a hash of its title, `split:heldout`, the others `split:dev`.

- `user` (the default) writes your suite folder, `$XDG_CONFIG_HOME/cedarloom/bench/`; `project` writes `.cedarloom/bench/` in the current repository.
- It refuses an issue without a `Check:` command or a merged pull request, and one whose prompt lacks a string, pattern, exit code or path that its graded tests assert, naming why; the reference files are read at the merge commit in the current clone, which must hold it. It prints the checks it added ([Suites from finished tasks](../plugins/bench.md#suites-from-finished-tasks)).
- `bench add --dry-run` writes nothing and prints what it would add.
- `--json` prints `{ "file", "task", "reason" }`: the suite file, the task with its tags, checks and start commit, and the reason `bench suggest` gives it (`null` when the watcher's task records hold no merge of it).

## `cedarloom bench remove <owner/repo#n> [--suite <name>] [--scope user|project]`

Takes the issue's task out of the suite; it refuses the suite's last task.

## `cedarloom bench list [--json]`

Prints the suites of your suite folder and the current repository's, each with its tasks, their repository (`unknown` without one) and their tags. With `--json`, each task also has `ran`: the agent, model, effort and flow the watcher's task record says it was built with, or `null`.

- `bench list --json` prints an array of each suite with its `scope` (`user` or `project`), `file`, `name`, `configurations`, `tasks` and `tokenCap`, or for a suite file the bench refuses its `scope`, `file` and `error`; either way a refused file exits 1.

## `cedarloom bench screen [<suite name or file>]`

Runs the plugin's `bench.mts`, which lists the strings, patterns, exit codes and paths that the tests a task's checks run assert and its prompt does not contain ([Suites from finished tasks](../plugins/bench.md#suites-from-finished-tasks)). A reviewer's further gaps print as advisory; the verdict is stored per task and screen version.

- It exits 1 when a task has such a missing fact. A task without reference files is not screened.
- It reads the reference files at each task's merge commit in the current clone, which must hold it, and needs no `features.bench`: it spends no worker run.

## `cedarloom bench rescore [<suite> | --run <run>] [--missing] [--scorer checks|findings|judge]`

Runs the plugin's `bench.mts`, which grades the suite's retained runs again with no worker run: `checks` runs each task's checks on a clone at its start with the run's retained diff applied, `findings` has the review and judge read the diff again, `judge` has the judge score a solved run's diff ([Judge score](../plugins/bench.md#judge-score), [Retained trials](../plugins/bench.md#retained-trials)).

- A run is graded again by a scorer where its line has no grade of it, and without `--missing` also where the task's checks, the review or the judge changed since the grade. A second call with nothing new changes no line of `bench.jsonl`.
- `--run` grades the runs of one bench run alone, by its id, in a clone of its repository.
- `--scorer` grades one scorer only; all three without it. It prints how many runs it graded again.
- It needs `features.bench`.

One rescore runs at a time; a second one is refused.

## `cedarloom bench runs [--json]`

Runs the plugin's `bench.mts`, which lists the bench runs in `bench.jsonl`, the newest first: the run's id, suite, state, configurations, solved tries, time, tokens and list price. It needs no `features.bench`.

- The state is `running`, `done`, or `stopped` before its planned tries.
- It says when your models, flow or rules changed since the last run, or a new model appeared.
- It lists each [regression](../plugins/bench.md#diff-and-regressions) with its `bench diff` command.
- `--json` prints `{ "runs", "changed", "regressions" }` ([Runs and tries](../plugins/bench.md#runs-and-tries)).

## `cedarloom bench show <run> [<try>] [--json]`

Prints one bench run by its id: each configuration's [measures](../plugins/bench.md#measures) with their likely range, what they advise, the best setup with the cheapest and fastest as good as it, the setups no other beats and those clearly worse, up to which effort more effort paid off, while it runs where each setup stands, and its tries. With a try's number, prints that try: its setup, score, checks, findings, time, cost, changes and the last 100 lines of its log. It needs no `features.bench`.

- `--json` prints `{ "run", "advice", "named", "efforts", "setups", "tasks", "parts", "judge", "tries" }`, and for a try `{ "run", "try" }` with its log ([Runs and tries](../plugins/bench.md#runs-and-tries)).
- It exits 1 for a run or try that is not recorded.

## `cedarloom bench use <run> [--json]`

Prints, per risk class of one bench run, the setup that won and the `cedarloom config set` lines that would build such tasks in it, which it never runs: the model, also per issue size, the reviewer and the flow, each with its value now ([Use a result](../plugins/bench.md#use-a-result)). It runs in a clone of the run's repository and needs no `features.bench`.

- It says where the data is too thin to be sure of the winner.
- `--json` prints `{ "run", "classes", "set" }`.
- It exits 1 while the run still runs.

## `cedarloom bench today [<suite name or file>] [--json]`

Without a suite name and before your first suite exists, it answers for no tasks. Prints the configuration your config runs most of the suite's tasks in now, by their risk class: the first `models.build` candidate, in the flow of that class, and the median price, time and tokens of a try of each model, effort and task size over its earlier runs in this repository, or that there is none. `--json` prints `{ "suite", "today", "levels", "models", "efforts", "k", "prices" }`, where `levels` holds per risk class the setup your config gives it (`null` without a `models.build` candidate), and `models` lists the models of your build role and `grades` on an agent whose tokens the bench can read, `k` is `bench.k` and `prices` is empty without an earlier run ([Runs and tries](../plugins/bench.md#runs-and-tries)).

## `cedarloom bench export <run> [--with-titles] [--dry-run]`

Prints one bench run as JSON made to be shared, then writes the same text to `cedarloom-bench-<run>.json` in the current folder ([Sharing a run](../plugins/bench.md#sharing-a-run)). It needs no `features.bench`.

- The file holds no code, prompt, log, ticket text, path, repository, account or host name. Tasks are numbers; `--with-titles` adds the titles you gave them in the suite, except one with a slash, an `@`, a `#`, a dot or colon within a word or an IPv4 address. Read those titles in the printed text before you share the file: a name in plain words stays in them. The command lists the titles with that warning before it writes the file.
- `--dry-run` prints the same and writes no file.
- It exits 1 for a run that is not recorded, has no try or still runs, and where the file already exists.

## `cedarloom bench compare <file or run>... [--json]`

Prints exported files and your own runs, by their ids, side by side: each setup's score, solve rate, time, tokens and cost with their likely range, and the best of each. Where the tasks differ, or a file does not say which tasks it holds, it says that the numbers cannot be compared and prints each file alone. It takes 2 to 20 of them, each file up to 8 MiB, and exits 1 for a file that does not fit the [schema](https://cedarloom.github.io/cedarloom/schema/cli/bench-export.schema.json).

- `-` in place of a file reads up to 20 files from stdin as one JSON list, up to 8 MiB together.
- `--json` prints `{ "tasks", "judges", "files", "setups", "parts" }`: `tasks` is `same`, `different` or `unknown`, and `parts` holds the measures over all files where it is `same`, else those of each file.

## `cedarloom bench diff <started A> <started B> [--json]`

Runs the plugin's `bench.mts`, which prints what changed between two bench runs, each by its id or the time it started, per configuration both ran, and how each measure moved on the tasks both ran with its paired 95% interval ([Diff and regressions](../plugins/bench.md#diff-and-regressions)). It needs no `features.bench`, and exits 1 for a run that is not recorded.

- `--json` prints `{ "before", "after", "added", "removed", "setups" }`.

## `cedarloom bench stop [<run>]`

Stops the running bench run: the try under way ends unrecorded, its finished tries stay. It exits 1 when none runs, or when the run given by its id is not the running one.

## `cedarloom bench clean`

Runs the plugin's `bench.mts`, which removes the kept trials of every suite (`bench.retainTrials`, [Retained trials](../plugins/bench.md#retained-trials)) last written more than 14 days ago, and prints how many.

## `cedarloom bench report [<suite>] [--since <t>] [--latest] [--by plugin|skill|mcp|model|account|inventory]`

Runs the plugin's `bench.mts`, which reads `bench.jsonl` (with `--latest`, each suite's newest suite run per repository alone) and prints, per risk class, size and language, each configuration's [measures](../plugins/bench.md#measures) with a 95% interval clustered by task and the best configuration of each, and per risk class for two configurations on the same tasks their paired difference with its interval, `not separable` when it holds 0 ([Bench report](../plugins/bench.md#bench-report)). With `--by`, it prints instead one row per plugin, skill, MCP server, model, account or inventory.

## `cedarloom bench promote [<suite>] [--json]`

Runs the plugin's `bench.mts`, which prints, per risk class of the suite's held-out runs, each configuration's solve rate with its 95% interval, tokens and minutes per solved task and its verdict against the best; the pick, the cheapest configuration as good as the best, or the `k` that would decide it; and the `cedarloom config set models.build.<risk>` and `models.review.<risk>` lines a decided pick suggests, which it never runs ([Bench promote](../plugins/bench.md#bench-promote)).

## `cedarloom bench suggest [--repo <owner/repo>] [--pick <n>] [--json]`

Prints the merged tasks of the current clone's repository (or of `--repo`) in the watcher's task records whose issue `bench add` would take and no suite holds, only one of titles that read alike, by kind and size, several tries and the lowest task scores first, then the newest, with each row's reason in `WHY`.

- `bench suggest --pick <n>` picks a representative set of n: kinds and sizes in proportion, each kind, each size and then each risk class at least once while n allows.
- `--json` prints an array of `{ "task", "title", "kind", "size", "risk", "reason", "ran" }`, `ran` as in `bench list --json`.
- It adds none.
