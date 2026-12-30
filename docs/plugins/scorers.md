# Scorer files

This page of [the plugin](index.md) defines the scorer file: one rubric that a judge model grades finished jobs by, or one command of yours that grades them without a model ([Rubric scores](../monitor.md#rubric-scores)). `score.mts` checks each scorer file by these rules, in `scorerOf` of `packages/monitor/src/scorer-file.mts`. [`cedarloom scorer`](../cli/scorer.md) lists, writes, checks and tries scorers.

## File

A scorer is the file `<slug>/scorer.md` in a scorers folder: the plugin's `packages/monitor/src/scorers/`, yours or a repository's `.cedarloom/scorers/` ([Rubric scores](../monitor.md#rubric-scores) gives the folders and their order). The slug only names the folder: `name` names the scorer. Two scorers of one `name` in one folder are an error.

The file is front matter between two `---` lines, then the rubric, or nothing where the front matter names a `command`. A rubric scorer:

```markdown
---
schemaVersion: 1
name: verbosity
description: "Whether the run's messages and pull request text are as short as their content allows."
scopeMode: task
labels:
  - value: concise
    score: 1
    description: "Messages open with the result and hold no recap, offer, hedge or restated heading."
  - value: bloated
    score: 0
    description: "Long recaps, or text several times longer than its content."
passingScore: 0.5
samplingRate: 100
---
Grade the agent's text to people: its messages, and the pull request, issue and comment bodies it wrote.
```

## Front matter

The front matter, which has a [JSON Schema](../../site/docs/file-formats.mdx), is YAML 1.2 (the `yaml` package reads it): a map of keys with no alias, no tag beyond the core schema and no key twice. A number is a YAML number from 0 up, such as `1` or `0.25`: no sign. An `x-` key may hold any YAML value.

| Key | Required | Value |
| --- | --- | --- |
| `schemaVersion` | yes | `1`: the version of this form. |
| `name` | yes | The scorer's name, a text that is not empty. A scorer replaces one of the same name in a folder read before it. Rows of `scores.jsonl` and `scoring.scorers` name it. |
| `description` | no | One line the judge reads beside the name. |
| `scopeMode` | yes | `task`: the scorer grades a whole finished job. |
| `labels` | yes | The grades the judge picks from: a list of at least two maps (below). |
| `passingScore` | yes | A number from 0 to 1. A grade passes when its label's `score` is at or above it. |
| `samplingRate` | no | A number from 0 to 100, 100 by default: the percent of the jobs `scoring.sample` picks that this scorer grades. |
| `command` | no | The program and its arguments, a list of strings, in place of a rubric ([Command](#command)). |
| `x-<name>` | no | Any value of the form above, not read: a key of your own. |

Any other key is an error. A scorer names no model: the [judge role](index.md#model-map) picks the judge's.

## Labels

Each label is one `- value: ...` map of the `labels` list, its keys indented under it, each with a scalar value:

| Key | Required | Value |
| --- | --- | --- |
| `value` | yes | The label's name, a text that is not empty; the labels of one scorer differ. The judge answers with it. |
| `score` | yes | A number from 0 to 1. |
| `description` | no | What a run of this label looks like, for the judge. |
| `x-<name>` | no | A scalar, not read. |

One label's `score` is at or above `passingScore` and one is below it, so a run can pass and fail.

## Rubric

Without a `command`, the text after the front matter is the rubric, and it is not empty. The judge reads it after the labels, with the condensed transcript of the job ([Rubric scores](../monitor.md#rubric-scores)), and answers with one label and a one-sentence reason.

## Command

What can be checked without judgment belongs in a script: it costs no tokens and answers the same every time. A scorer with a `command` has no rubric. A command scorer, `verbose-diff/scorer.md`:

```markdown
---
schemaVersion: 1
name: verbose-diff
scopeMode: task
labels:
  - value: small
    score: 1
  - value: large
    score: 0
passingScore: 0.5
command: [node, check.mjs]
---
```

with `verbose-diff/check.mjs` beside it:

```js
import { readFileSync } from 'node:fs';

const { changedFiles } = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify({ label: changedFiles.length > 10 ? 'large' : 'small', reason: `Changed files: ${changedFiles.length}.` }));
```

- Only a scorer in your own folder (`$XDG_CONFIG_HOME/cedarloom/scorers/`) may name a command. In a repository's `.cedarloom/scorers/` it is an error that names the scorer, so a clone runs no code. The guard lets no agent session write your scorers folder.
- The command runs without a shell, in the scorer's folder, with your environment and no sandbox. A program with a `/` is a path from that folder, any other one is looked up in `PATH`. Keep its script in the scorer's folder: one an agent can edit runs as you.
- Standard input is the finished job as one JSON object: `repo`, `issue`, `pr`, `job`, `outcome` (each `null` where unknown), `messages` (each `session`, `role` and `text`), `toolCalls` (each `session`, `name`, `input` and `error`, `null` where the call did not fail) and `changedFiles` (each `path`, `added` and `removed`, from the successful edit calls).
- It prints one line of JSON, `{"label": "<a label value>", "reason": "<one sentence>"}`; the last line that holds a JSON object counts, whatever its label.
- It has 60 seconds. A command that does not start, exits with another code than 0, runs longer or names no label of the scorer is an error: it is logged, writes no row and is tried again by the next run. It never counts as a failed task.
