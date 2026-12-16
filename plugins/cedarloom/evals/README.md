# CedarLoom evals

These suites check that each skill and agent of the `cedarloom` plugin does what its text says on tasks taken from real issues and pull requests, so a change to the text can show its pass rate, tokens and cost before and after. They run with `claude plugin eval`, which loads the plugin and runs each case in a fresh Claude Code child session.

## Layout

| Path | Holds |
|---|---|
| `skills/<skill>/<case>/case.yaml` | one case of a skill: the prompt, the limits and the graders |
| `agents/<agent>/<case>/case.yaml` | one case of an agent, started from the session through the Agent tool |
| `triggers/<skill>/<case>/case.yaml` | one request that should or should not start a model-invocable skill |
| `<case>/setup.sh` | the scaffold: builds the small git repository the case works in (runs only with `--scaffold`) |
| `baselines/triggers.json` | the trigger suites' [baseline](#baseline) |

This folder is outside `skills/` and `agents/`, so the token budget does not count it and no session loads it.

### Cases

- One suite per skill or agent, tagged `skill-<name>` or `agent-<name>`, and the suite `rules`, tagged `rules`. Case names are `skill-<name>-<case>`, `agent-<name>-<case>` or `rules-<case>`.
- Each case cites the public issue or pull request it comes from in its `description`. A constructed case, for a rule no public task shows, says so in its `description` and names the rule's file and line instead.
- A trigger case is named `trigger-<skill>-<case>` and tagged `trigger-<skill>` and its split, `split:dev` or `split:heldout`, by the bench's rule (`splitOf` in `bench/bench.mts`: one name in three is held out). Its prompt is the request alone; its one grader checks that the session loads `cedarloom:<skill>` (`min: 1`) or, for a near miss, never does (`min: 0`, `max: 0`).
- A case that only checks classification ends its prompt with a stop line ("write the lines ..., then stop"), so it costs a few turns.

### Tools

A case lists the tools it needs in `execution.allowed_tools`: a case that changes a file needs `Edit` or `Write`, one that runs a command or commits needs `Bash`.

- The gated tools (`Bash`, `Write`, `Edit`, `WebFetch`, `mcp__*`) reach a case only when the case lists them and the command grants them with `--allow-tools`; otherwise the runner removes them.
- A run pre-approves the read-only tools a case lists in `allowed_tools` (`Read`, `Glob`, `Grep`, `Skill` and others), inside the run's workspace and the skill folders of the plugin under test, so a skill can read the files in its own folder. A read anywhere else needs a path rule such as `--allow-tools "Read(//data/**)"`; a bare `Read` grant adds no path.
- One-case runs showed this. A read of a file in the plugin's skill folder succeeded with and without a bare `Read` grant. A read of the repository's `AGENTS.md`, outside the plugin, was denied in both.

Source: [Grant tools](https://code.claude.com/docs/en/plugin-evals#grant-tools).

### Graders

| Check | Passes on |
|---|---|
| `tool_used` | a tool or skill was or was not called |
| `regex` | the last message, the trace or a file in the workspace |
| `file_exists` | a file the run created or removed |
| `llm` | a stated criterion the default judge (`haiku`) checks |

- `tool_used` has `min: 1` unless set, so a "never called" check sets both `min: 0` and `max: 0`.
- `file_exists` sees only files the run created or removed; check a scaffold file with a `regex` on its contents.

## Run

From the repository root, signed in to Claude Code:

```sh
# one suite
claude plugin eval plugins/cedarloom --allow-tools Bash Edit Write WebFetch --tag skill-workflow --scaffold --no-publish --keep-temp --runs 3 --json skill-workflow.json
# one case
claude plugin eval plugins/cedarloom --allow-tools Edit --case skill-workflow-config-value-routine --scaffold --no-publish
# everything
claude plugin eval plugins/cedarloom --allow-tools Bash Edit Write WebFetch --scaffold --no-publish --keep-temp --runs 3 --max-cost-usd 20 --json all.json
```

- `--allow-tools` grants the gated tools for the whole run, and each case still gets only the ones its `allowed_tools` lists, so the full list above is safe for any selection. A one-case run can grant just that case's list.
- Granted `Bash` runs in Claude Code's OS sandbox: built in on macOS, and on Linux it needs `bubblewrap` (`bwrap`) and `socat` installed ([Sandboxing](https://code.claude.com/docs/en/sandboxing)).
- `--scaffold` runs the cases' `setup.sh` (bash, as you); without it those cases run in an empty workspace and fail.
- `--keep-temp` keeps each run's temporary folder, with its `trace.jsonl` (`tracePath` in the JSON); the traces hold the token counts a pull request comparison needs and are deleted without it.
- `--no-publish` keeps the HTML report local; by default it is published to claude.ai where the account supports it.
- The first run asks whether you trust this plugin directory; `--trust-plugin` asserts it where nothing can ask (CI).
- Results (`aggregate-result.json`, `report.html`) go to the folder the run prints, by default `<eval dir>/results/<timestamp>/`, or to `--output-dir`; do not commit them, except the [baseline](#baseline).
- `--runs` defaults to 3 per case; `--model` pins the model for every case, `--judge-model` the judge.

### Suites

| Suite | Cases | Gated tools its cases list |
|---|---|---|
| `skill-audit` | planted duplicate, wrong default and dead link with the tree unchanged; two instruction files that contradict; a clean target; one rule file with each kind of the rule file prompt at a known line; in fix mode, whole-line cuts with the Never rule kept, a budget only protected text could meet, a reword request, one diff per finding, a Never rule that stays a flag and a description that keeps its trigger sentences | `Bash`, `Edit`, `Write` |
| `skill-backlog` | semantic duplicates whose canonical issue keeps the source's unique requirement; an issue body that addresses AI agents; Strict mode with a feature the user keeps against the critique | `Bash`, `Write` |
| `skill-maintain` | grouped dependency updates; a stale knowledge entry re-checked; a fresh one reused; no settings in a run nobody answers taken as audit-only, with no file changed; a resumed pass that skips the component its ledger shows inspected | `Bash` |
| `skill-setup` | read-only plan on a bare repository (warnings, the `cedarloom setup` plan, `AGENTS.md`, the issue template); no orchestration; an existing `AGENTS.md` | `Bash` |
| `rules` | the working rules reach a new session | none |
| `trigger-audit`, `trigger-research`, `trigger-scout`, `trigger-spec`, `trigger-workflow` | per model-invocable skill, 12 requests its description should start it on and 8 near misses it should not | none |

The suites of the repository skills (`skill-audit` to `skill-setup` above) run on small scaffolded repositories and need `--scaffold`. Run them with `--model opus --allow-tools Bash Edit Write`; both sides of a comparison use the same `--model` and `--judge-model`.

### Trigger suites

The trigger suites test the skill descriptions, the only text an agent sees before it starts a skill ([Optimizing descriptions](https://agentskills.io/skill-creation/optimizing-descriptions)). Tune a description on `split:dev`, then confirm it on `split:heldout`, which the tuning never saw:

```sh
claude plugin eval plugins/cedarloom --tag split:dev --case 'trigger-spec-*' --ablation none --no-publish --runs 3
claude plugin eval plugins/cedarloom --tag split:heldout --case 'trigger-spec-*' --ablation none --no-publish --runs 3
```

- `--ablation none` makes the `tool_used: Skill` grader count: by default a run adds a no-plugin arm and reports that grader only as whether the plugin fired.
- A trigger case needs no scaffold and no gated tool; it stops within 3 turns.
- A new case takes its split tag from its name: `node --input-type=module -e "import { splitOf } from './plugins/cedarloom/bench/bench.mts'; console.log(splitOf('trigger-<skill>-<case>'))"`.

## Cost

Each run is a full Claude Code child on your own credential (`claude plugin eval --help`):

- A claude.ai login spends the plan's usage.
- An `ANTHROPIC_API_KEY` in the environment bills the API (confidence: medium, from the CLI's messages, not yet seen on a run).

The run reports an estimated cost per run (`cost_usd`) and for the judge (`judge_cost_usd`); `--max-cost-usd` stops the run with partial results when the estimate reaches the cap.

## Before and after in a pull request

A pull request that changes a skill or agent text reruns the suites it affects before (on the merge base) and after (on its head), with the same `--runs`, `--model`, `--judge-model` and `--allow-tools` and the same case files: the head's. When the pull request also adds or edits cases, both runs still use the head's cases, so a change in pass rate comes from the skill or agent text, not from the cases.

1. Run `git fetch origin`, update the branch with `main` if it is behind, then take the base: `git merge-base origin/main HEAD`. Do not run the before side on a newer `main`.
2. Add a worktree at that commit (`git worktree add --detach <path> <merge base>`) and replace its cases with the head's, so cases the head removed or renamed go too: `git -C <path> rm -r -q plugins/cedarloom/evals`, then `git -C <path> checkout <head SHA> -- plugins/cedarloom/evals`, with the SHA from `git rev-parse HEAD` in the branch's checkout (inside `-C <path>`, `HEAD` is the merge base). Run the before side there.
3. Run the after side in the branch's own checkout.

Compare only complete runs: both sides ran every selected case `--runs` times. A run stopped early, by `--max-cost-usd`, a failed child or an interrupt, has partial results; rerun it (with a higher cap) before it goes in the table. The pull request puts one table in its body and names the model, the judge and the run count above it:

| Suite | Pass rate before | Pass rate after | Tokens before | Tokens after | Wall time before | Wall time after | Cost before | Cost after |
|---|---|---|---|---|---|---|---|---|

Every column counts the with-plugin runs only (the suite's runs of the `with` arm), so both sides compare like with like whether or not the no-plugin arm ran:

- Pass rate: passing runs over all runs, counting each of a case's `--runs` runs on its own. A case that passes 2 of its 3 runs adds 2 passing runs and 3 runs. The no-plugin arm's pass rate is a separate figure over its own runs, never mixed into this one.
- Tokens: the sum of `inputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens` and `outputTokens` over every model in the `modelUsage` of each run's final `result` event in its `trace.jsonl`. `modelUsage` covers the main thread and its subagents, `usage` only the main thread. The run keeps the trace only with `--keep-temp`.
- Wall time: the run's duration.
- Cost: the sum of `costUsd` and `judgeCostUsd` in the JSON.

Before you read a pass rate, sort each failed check of a failing run by its trace into one of three causes. One run can fail checks for more than one cause:

- Agent: the skill or agent text led the run to the wrong result. Only these failures count against the text.
- Grader: the run did the right thing, but a check misread it, such as a `regex` too strict or a judge's wrong call.
- Harness: the run never had a fair chance, because the scaffold failed, a tool was not granted, the sandbox denied a step, or the cost cap stopped it.

Fix a grader failure in the case. Fix a harness failure where it lies: in the case, or in the command or environment of the run, such as an `--allow-tools` grant the command lacks. Then rerun both sides with the same settings.

A pull request that lowers the pass rate of an affected suite does not merge until the case is fixed, or the drop is explained in the pull request and accepted in its review.

## Baseline

`baselines/triggers.json` is the result of one full run of the trigger suites, the baseline a description change compares against. It is the run's `--json` file, without its temporary trace paths and Claude Code version, and with the plugin's path as `plugins/cedarloom`; it is the only committed result. It ran at commit 9465bcc (plugin 0.40.0), from the repository root, and its commit message names the Claude Code version:

```sh
claude plugin eval plugins/cedarloom --case 'trigger-*' --ablation none --no-publish --runs 3 --model opus -j 3 --max-cost-usd 70 --json triggers.json
```

| Suite | Passing runs |
|---|---|
| `trigger-audit` | 59/60 |
| `trigger-research` | 58/60 |
| `trigger-scout` | 60/60 |
| `trigger-spec` | 60/60 |
| `trigger-workflow` | 37/60 |

All 100 cases ran 3 times each (`partial: false`), at an estimated 38.05 USD. A run that ends with `Reached maximum number of turns (3)` is the cases' own stop: it is graded like any other.

A later run compares against it:

1. Run the command above, with the same `--runs`, `--model` and `--ablation`, on the branch's head; it writes `triggers.json`.
2. Compare the passing runs per suite, baseline first:

   ```sh
   jq -rn --slurpfile b plugins/cedarloom/evals/baselines/triggers.json --slurpfile a triggers.json 'def rates(r): [r.cases[] | {s: (.name | capture("^trigger-(?<s>[a-z]+)-").s), p: ([.arms.with[] | select(.passed)] | length), n: (.arms.with | length)}] | group_by(.s) | map({key: .[0].s, value: "\(map(.p) | add)/\(map(.n) | add)"}) | from_entries; rates($b[0]) as $x | rates($a[0]) as $y | ($x + $y | keys[]) as $k | "\($k)\t\($x[$k] // "-")\t\($y[$k] // "-")"'
   ```

3. A suite that passes fewer runs than the baseline needs the drop explained, as in [Before and after in a pull request](#before-and-after-in-a-pull-request). A change that the owner accepts as the new level replaces `baselines/triggers.json` with that run's file, made the same way, and updates the table and the commit above.
