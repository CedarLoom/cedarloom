# Terminal and owner questions

This page of [the plugin](index.md) states terminal questions and owner questions.

## Terminal questions

With `features.away` on, the agent may use the question tool (`AskUserQuestion`) and plan mode (`EnterPlanMode`) until you go away. This section states Claude Code; what the switch does on Codex, Antigravity and OpenCode: [Agents](index.md#agents).

- The key `mode` sets how a session starts: `here` (default) or `away`; the loader refuses any other value. Set it in the user or local config; the project config may not set it. A key in the user config looks like this:

  ```json
  {
    "mode": "away"
  }
  ```
- `/cedarloom:away` takes every session of this plugin install on this machine away at once, workers' included, and each that starts or resumes meanwhile, until `/cedarloom:away off`; `30` or `30m` (minutes), `2h` or `until 07:30` (local time, the next such time) set an end, where the away ends on its own. A span that ends before the current away, or text it cannot read, changes nothing. Each away line names the folder and process that set it. `off` typed in any interactive session, an Orca chat included, ends the away of every session, and the away the mode started that session in; a session the mode started away elsewhere stays away until `off` there. The command sets the away in any session where it expands, a headless one too (`claude -p` or a stream-json message); only an `off` in a session a person answers in ([owner questions](#owner-questions)) ends it. The hook cannot tell a prompt you type from one a host types for you: a worker's session reads as interactive too, so an `off` that reaches its prompt ends every session's away, except in an Orca-dispatched worker, where `off` changes nothing.
- While away, the `PreToolUse` hook refuses both, giving the rule as its reason: open questions with recommendations go where the task brief sends them, else into one issue per question in the project's tracker labelled `cl:needs-decision` (`labels.decision`), else the report; safe, reversible recommendations are taken and the work goes on; no chat-text interviews. It does the same in a session nobody answers in ([owner questions](#owner-questions)), and when it cannot start ([`onFailure: "block"`](https://code.claude.com/docs/en/hooks#block-the-action-when-a-hook-fails)).
- `/cedarloom:away off` comes back and asks every queued [owner question](#owner-questions) in one message ([The question queue](../questions.md#the-question-queue)); when already here, it only asks them. A `UserPromptSubmit` hook starts the same return at the next prompt of the session that set a span, once the span ended, and writes the span's marker file (`ask/returned-<end>.json`) so it starts once. It skips a session nobody answers in, one still away by the mode, and the away command itself; it writes only the marker, so no away ends there. Other sessions, workers among them, never start it; a scheduled task or `/loop` turn in that session does. The other agents keep `off`.
- A `SessionStart` hook starts a new process or a resumed conversation in the mode and, while away or where the entrypoint shows nobody answers (`CLAUDE_CODE_ENTRYPOINT` unset or `sdk-*`, or an Orca-dispatched worker: `ORCA_STRUCTURED_SESSION=1` with `ORCA_TERMINAL_HANDLE` starting `structworker_`, [Orca sessions](../agents/orca.md)), adds the state as one line. Here, it adds the here line on a resume, compaction or fork, to correct an earlier away line, and nothing on startup or `/clear`. `/clear`, compaction and a fork keep the state. A `UserPromptExpansion` hook sets the state when a prompt's command expands ([hooks reference](https://code.claude.com/docs/en/hooks#userpromptexpansion)), so the same text in a scheduled task, a `/loop` iteration or another session's message sets nothing.
- The state is one machine-wide file (`ask/all.json`: the away's end, when it began, and the folder and process that set it) and one file per Claude Code process (`ask/<CLAUDE_PID>.json`: the away the mode started it in, or here once `off` ended it) in the plugin's data folder, `~/.claude/plugins/data/<id>/`, one per plugin install and user account ([plugins reference](https://code.claude.com/docs/en/plugins-reference#environment-variables)). A process file it cannot read, or none where the mode is `away`, means away until off; a machine-wide file it cannot read means away until off, none means no machine-wide away whatever the mode. A session under another OS user, in a container with its own home, with another Claude Code config folder (`CLAUDE_CONFIG_DIR`) or with a copy loaded by `--plugin-dir` (its own id, `cedarloom@inline`) does not see the machine-wide file. `CLAUDE_PID` is set in the Bash tool too, so a model could change the state by writing or deleting a file.
- On Windows (untested) the hooks start `node` without a shell, so `node.exe` itself must be on the PATH: with only a `.cmd` or `.bat` shim, `/cedarloom:away` cannot keep its state.
- `disableAllHooks` turns the hooks off.

## Owner questions

An owner question waits as an issue labeled `cl:needs-decision` in the repository, or as a worker's question on a pull request or issue labeled `cl:needs-human`. On a public repository the question is public.

| Label | Meaning |
| --- | --- |
| `cl:plan` | CedarLoom may read and plan the issue and ask on it; no work starts |
| `cl:needs-decision` | a question waits for the owner |
| `cl:deferred` | parked by the owner: it does not start and the question queue skips it |
| `cl:follow-up` | found during other work and reported by workers, reviewers and jobs; you choose whether it starts |
| `cl:needs-triage` | filed through the issue template; read it before adding another label |
| `cl:removal-ok` | your consent to remove the issue: a session may close it as not planned or a duplicate, or drop Done when items ([Removals need your consent](github.md#removals-need-your-consent)) |
| `cl:from-backlog` | an automated backlog run's [plan issue](#plan-issues): nothing changed; accept its items, or close it |
| `cl:from-maintain` | a maintain run's [plan issue](#plan-issues): nothing changed; accept its items, or close it |
| `cl:plan-accepted` | you accept a [plan issue](#plan-issues): its accepted items are filed as issues; only you set it |
| `cl:uncapped` | lifts the usage caps of its task ([Usage cap](../watcher/start-order.md#stall-and-usage-cap)); only you set it |
| `cl:model:<target>`, `cl:effort:<effort>`, `cl:vendor:<agent>` | runs its task on other models than its risk class picks ([Model override](../watcher/start-order.md#model-override)); only you set them |
| `cl:risk:routine`, `cl:risk:elevated`, `cl:risk:critical` | sets its task's risk class; a session may only raise it, and a class below the task's own counts only from you ([Risk label](../watcher/start-order.md#risk-label)) |
| `cl:needs-human` | waits for you: the watcher starts no work on it until you remove the label |

Rejected work is closed as not planned, with no label. `cedarloom setup` lists the labels the repository lacks and creates them once you approve.

### Plan issues

An automated backlog run (the backlog skill as `autonomous` or `recurring`, the watcher's [backlog run](../watcher/scheduled.md#maintain-and-backlog-runs) among them), the watcher's maintain run and the kaizen skill's [improvement step](../monitor.md#improvements) file at most one issue per run: a plan of their proposals. Nothing is built from it until you accept items.

- **Plan.** Titled `Plan: backlog <date>`, `Plan: maintain <date>` or `Plan: kaizen <date>`, labelled `cl:needs-human` and its source, `cl:from-backlog`, `cl:from-maintain` or `cl:from-improve`. Each proposal is a numbered checklist item with its why, impact and evidence, and the issue it becomes. An item marked removal closes issues or drops Done when items.
- **One per source.** A run with nothing to propose files nothing. While a plan of the source is open and not yet accepted, a run adds its new items to that plan, keeping the numbers and your ticks, comments which items it added and labels it `cl:needs-human` again. An item an open plan holds is not proposed again, nor one a closed plan dropped: an item you dropped stays dropped. An accepted item may come back in a later plan once the issue it became is closed.
- **Accept.** Tick the items you accept, or comment `accept 1,3` or `accept all` on a line of its own, then add the label `cl:plan-accepted`. An item counts when ticked, or named in such a comment by a trusted author ([Trusted text](../watcher/follow-ups.md#trusted-text)) posted after a run added it, so `accept all` takes no item a later run added; an agent's comment does not count. The label counts only when its last adder has write access or is in `trustedAuthors`, and only when added after the plan was filed. The [guard](github.md#guard) refuses a session that sets `cl:plan-accepted`, so the label is yours alone: look over the ticks before you add it.
- **Filing.** A script with no model, `plan.mts accept`, files each accepted item as an ordinary issue with its body and a line naming the plan. It labels the issue with the repository's ready label where [ready issues](../watcher/start-order.md#ready-issues) are on and the body passes the ready check, else `cl:plan`. It records each issue's number in the plan at once, so a rerun files none twice, then comments what it filed and dropped and closes the plan as completed. A plan the step refuses (a label it does not count, or checkbox items and hidden item data that differ, as after a hand edit of the body) gets one comment saying why, and loses `cl:plan-accepted`: fix it, restoring the body from its history on GitHub, and add the label again. A run adds no items to a plan whose body is broken that way. The items you did not accept are dropped. The watcher runs it on each plan with `cl:plan-accepted` in a watched repository that is not paused, on the ready issues' read; without the watcher, run `node watcher/plan.mts accept <owner/repo> <number> [--ready]` in the plugin folder; `--ready` adds the repository's ready label to an item whose body passes the ready check.
- **Removals.** Accepting a removal item gives no consent: each issue it closes as not planned or a duplicate, or whose Done when items it drops, still needs your `cl:removal-ok` ([Removals need your consent](github.md#removals-need-your-consent)).
- **Drop all.** Close the plan; its items stay dropped.

`/cedarloom:away off` asks in one message the worker questions and `cl:needs-decision` issues of every watched repository (`cedarloom todo`), and this repository's where it is not watched. No hook input tells a typed command from a piped one, so `off` changes nothing outside `default`, `acceptEdits`, `plan`, `auto` and `bypassPermissions` mode, or where `CLAUDE_CODE_ENTRYPOINT` is unset or starts with `sdk-` (Agent SDKs and `claude -p`; a TypeScript SDK or `claude -p` child of an IDE session keeps its value), or in an Orca-dispatched worker (`ORCA_STRUCTURED_SESSION=1` and `ORCA_TERMINAL_HANDLE=structworker_*`; the owner's Orca chat stays attended): there the question tool and plan mode stay refused.
