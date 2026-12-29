# Bench suite files

This page of [the plugin](index.md) defines the bench suite file: the tasks [the bench](bench.md) runs and the configurations it runs them in. `bench.mts` checks each suite file by these rules, in `suiteOf` of `packages/watcher/src/bench-suite.mts`, and refuses a suite with a wrong, missing or unknown field, naming each wrong suite field and the first wrong field of each configuration and task.

## File

A suite is one JSON object in a file `<name>.json` of a suite folder ([Suites from finished tasks](bench.md#suites-from-finished-tasks)), or at any path `bench run` names. JSON is also valid YAML 1.2. Its [JSON Schema](../../site/docs/file-formats.mdx) lets an editor check it. A key that the tables below do not name is refused, in the suite, a configuration, its `review` and a task.

```json
{
  "schemaVersion": 1,
  "name": "default",
  "tokenCap": 2000000,
  "configurations": [
    { "agent": "claude", "model": "opus", "effort": "high" },
    { "agent": "claude", "model": "opus", "effort": "high", "variant": "no-review" }
  ],
  "tasks": [
    {
      "title": "acme/app#42",
      "prompt": "Make the importer skip empty rows.",
      "successCriteria": ["node --test test/import.test.mjs"],
      "startingRepoRefs": ["3f2c1e0d9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e"],
      "mergeRef": "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b",
      "referencePaths": ["test/import.test.mjs"],
      "tags": ["kind:fix", "split:dev"]
    }
  ]
}
```

## Suite

| Field | Required | Value |
| --- | --- | --- |
| `schemaVersion` | yes | `1`: the version of this form. |
| `name` | yes | The suite's name, a text that is not empty. |
| `configurations` | yes | A list of at least one configuration (below), no two of one label. |
| `tasks` | yes | A list of at least one task (below), no two of one `title`. |
| `risk` | no | `low`, `medium`, `high` or `critical`: the risk class of each task that has no `risk:` tag. |
| `tokenCap` | no | A whole number above 0, 2,000,000 by default: the tokens (input, output and cache writes) past which a run stops unsolved. |

## Configuration

A configuration is one way to run a task: an agent, a model and a harness variant. [The bench](bench.md#bench) states what each variant switches off and which agents take it.

| Field | Required | Value |
| --- | --- | --- |
| `agent` | yes | `claude`, `codex` or `antigravity`. |
| `model` | yes | A model, as a build candidate names it on that agent. |
| `effort` | as the agent needs | An effort, as a build candidate names it on that agent. |
| `variant` | no | `full` (the default), `no-plugins`, `no-rules`, `no-review` or `no-recheck`. Codex and Antigravity take `full`, `no-review` and `no-recheck`. |
| `review` | no | The one reviewer of the review and fix rounds of its runs: `agent`, `model` and `effort`, as `models.review` takes them. Not with `no-review`. |
| `flow` | no | Runs it as a flow run of this flow through the watcher's flow runner: a built-in one, such as `builtin/implement` or `builtin/implement-review`, yours or the repository's. [The bench](bench.md#bench) states which it refuses. With the `full` variant and no `version`. |
| `settings` | no | The settings its runs take in place of your user config's, as a partial user config: `{ "flow": { "gates": { "fixRounds": 1 } } }`. [Settings of a configuration](bench.md#settings-of-a-configuration) names the refused ones. |
| `tokenCap` | no | A whole number above 0: the token limit of its runs, in place of the suite's. |
| `version` | no | The CedarLoom version its workers run: a release tag, a branch, a full commit id or `pull/<n>` of CedarLoom/cedarloom. Claude Code only. |

Its label, `<agent>/<model>[/<effort>]/<variant>`, then `+review:<agent>/<model>[/<effort>]` with a `review`, `+flow:<flow>` with a `flow`, `+cap:<tokens>` with a `tokenCap`, `+{<key>=<value>,...}` with `settings` and `@<version>` with a `version`, names it in the matrix and `bench report`.

## Task

A task is one change to build in the repository `bench run` runs in.

| Field | Required | Value |
| --- | --- | --- |
| `title` | yes | A text that is not empty. `bench add` writes the issue as `owner/repo#n`. |
| `heading` | no | A text that is not empty: the issue's title. `bench add` writes it; each run's line in `bench.jsonl` keeps it beside the `title`, and the app's matrix shows it. |
| `prompt` | yes | The task, a text that is not empty. The worker gets it after a fixed preamble. |
| `install` | no | Shell commands to prepare dependencies in each clone before the worker or checks, for example `["pnpm install --frozen-lockfile"]`. Read these and the checks before running a suite. |
| `successCriteria` | yes | A list of at least one shell command: the task's checks. A run solves the task when each exits 0. Before the first run, the bench refuses the suite when a task's checks all pass at its start, as a run would measure nothing. |
| `startingRepoRefs` | yes | A list of one commit of the repository: each run starts there. |
| `mergeRef` | no | The commit that solved the task. The task's checks must pass there. |
| `referencePaths` | no, and only with `mergeRef` | A list of file paths in the repository: relative, with `/` between parts, none empty, `.`, `..` or `.git` in any case, and no `\`. Each is copied from `mergeRef` over a run's clone before its checks, so those files grade it. |
| `tags` | no | A list of texts. A task tagged `split:heldout` is in the held-out split, any other in `dev`. A task tagged `risk:low`, `risk:medium`, `risk:high` or `risk:critical` is of that risk class; without a tag it takes the suite's `risk`, and without that it is `unknown`, which `bench report` shows as its own class. A `risk:` tag of another class is refused. The tags `size:<size>` and `language:<language>` split the report the same way. |
| `repo` | no | The task's `owner/repo`; without it, the `owner/repo` of a `title` `owner/repo#n`. `bench run` refuses a task of another repository than the one it runs in. |
