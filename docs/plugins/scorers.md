# Scorer files

This page of [the plugin](index.md) defines the scorer file: one rubric that a judge model grades finished jobs by ([Rubric scores](../monitor.md#rubric-scores)). `cedarloom lint` and `score.mts` check each scorer file by these rules, in `scorerOf` of `plugins/cedarloom/lint.mts`.

## File

A scorer is the file `<slug>/scorer.md` in a scorers folder: the plugin's `monitor/scorers/`, yours or a repository's `.cedarloom/scorers/` ([Rubric scores](../monitor.md#rubric-scores) gives the folders and their order). The slug only names the folder: `name` names the scorer. Two scorers of one `name` in one folder are an error.

The file is front matter between two `---` lines, then the rubric.

```markdown
---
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

Each line is `key: value`. A value is plain or quoted whole, in double quotes (JSON escapes) or single quotes. A plain value holds no `: `, ends in no `:` and starts with none of ``[ ] { } # & * ! | > % @ ` ' "``; a ` #` in it starts a comment that ends the value, so quote a value that holds one. A key CedarLoom does not read (`workers`, `stages`, `output`, `model`, `runner`, `secrets`, `mcpServers` and `x-` keys) also takes a closed flow collection (`[...]` or `{...}`) or a block scalar (`|` or `>`). A number is digits with an optional decimal point, such as `1` or `0.25`, plain or quoted: no sign or exponent.

| Key | Required | Value |
| --- | --- | --- |
| `name` | yes | The scorer's name, a text that is not empty. A scorer replaces one of the same name in a folder read before it. Rows of `scores.jsonl` and `scoring.scorers` name it. |
| `description` | no | One line the judge reads beside the name, plain or quoted. |
| `scopeMode` | one of three | `task`: the scorer grades a whole finished job. |
| `workers`, `stages` | one of three | Taken in place of `scopeMode`, with any value of the form above. CedarLoom does not read it: the scorer grades each job, as with `scopeMode: task`. |
| `labels` | yes | The grades the judge picks from: a list of at least two maps (below). |
| `passingScore` | yes | A number from 0 to 1. A grade passes when its label's `score` is at or above it. |
| `samplingRate` | no | A number from 0 to 100, 100 by default: the percent of the jobs `scoring.sample` picks that this scorer grades. |
| `output`, `model`, `runner`, `secrets`, `mcpServers` | no | Taken with any value of the form above, and not read: the [judge role](index.md#model-map) picks the judge's model. |
| `x-<name>` | no | Any value of the form above, not read: a key of your own. |

Exactly one of `scopeMode`, `workers` and `stages` is given. Any other key is an error.

## Labels

Each label is one `- value: ...` map of the `labels` list, its keys indented under it, each a `key: value` line with a plain or quoted value:

| Key | Required | Value |
| --- | --- | --- |
| `value` | yes | The label's name, a text that is not empty; the labels of one scorer differ. The judge answers with it. |
| `score` | yes | A number from 0 to 1. |
| `description` | no | What a run of this label looks like, for the judge. |
| `x-<name>` | no | A plain or quoted value, not read. |

One label's `score` is at or above `passingScore` and one is below it, so a run can pass and fail.

## Rubric

The text after the front matter is the rubric, and it is not empty. The judge reads it after the labels, with the condensed transcript of the job ([Rubric scores](../monitor.md#rubric-scores)), and answers with one label and a one-sentence reason.
