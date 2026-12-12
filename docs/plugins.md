# The plugin

The plugin acts without being asked through hooks: small scripts Claude Code runs before a command or when a session starts, which refuse the command or add text to the session. This page states each hook with its settings and limits, the model map that gives each step its model, Code Mode and the filter for untrusted issue and pull request text. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts).

To install CedarLoom, start with [Get started](../README.md); for the commands you type, see [Skills](skills.md).

Every hook runs `node`, so Node.js must be on the PATH, in a version the [README](../README.md#requirements) names. Codex, Antigravity and OpenCode run the same hook scripts ([Hosts](#hosts)).

## Hosts

The Claude Code files are the source: `hooks/claude-code.json`, `claude-code/agents/*.md` and the manifest `.claude-plugin/plugin.json`. `node .github/scripts/host-files.mjs` writes the other hosts' files from them, and CI fails while a committed one is stale.

Each host has its notes, `hosts/<host>.md`: its command prefix, how questions and away work there, and its built-in review commands. The model line's `SessionStart` hook (`config.mts --hook`, with `--host codex`, `--host antigravity` or `--host opencode` on those hosts) adds the active host's notes to each session. The rules, skills, agents and hook lines every host loads name no host's command prefix, tool or built-in command, and refer to "your host notes" instead: the `Host-neutral text` step of `checks-core` fails on such a name outside `hosts/`, the host hook files and the generated host folders.

This table is the source of the differences between hosts:

| Feature | Claude Code | Codex | Antigravity | OpenCode |
|---|---|---|---|---|
| Skills | yes, typed `/cedarloom:<name>` | yes, typed `$cedarloom:<name>` | yes, typed `/<name>` | partial: loaded as `@cedarloom-<name>`; OpenCode discovers no skills folder in a plugin, so `hooks/opencode.mts` registers each skill. A V2 command is code, so no skill is a typed command |
| Review agents | yes, `claude-code/agents/*.md`, which the manifest lists | yes, `codex/agents/cedarloom-<agent>.toml`; Codex loads agents only from `~/.codex/agents/` or a project's `.codex/agents/`, so copy the files there | yes, `agents/<agent>.md` | yes, `opencode/agents/cedarloom-<agent>.md` with `mode: subagent` and a `permissions` list that denies every action but those of the Claude Code agent's tools, shell commands and edits on `ask`; OpenCode loads agents only from `~/.config/opencode/agents/` or a project's `.opencode/agents/`, so copy the files there |
| Built-in review commands | yes: a Claude reviewer runs `/code-review high` instead of a second pass of its own, and `/security-review` for a critical change only; `/cedarloom:maintain` runs `/skill-doctor` | no: Codex has none, so a Claude reviewer reviews without them | no: Antigravity has none, so a Claude reviewer reviews without them | no: a reviewer runs none |
| Working rules, mishap line, model line, host notes | yes | yes, once you trust the hooks in `/hooks`; each arrives whole within an `additionalContextLimit` of 4,000 tokens ([Codex hooks](https://learn.chatgpt.com/docs/hooks)) | yes | yes: OpenCode has no session start event, so the start scripts run at a session's first model request, the away switch's at each request, and their text goes into the system prompt of each request |
| Working rules for subagents | yes: each subagent but the plugin's own gets sections 7 and 8 at `SubagentStart`; the plugin's own agents carry their own lines | no: a subagent works from its brief | no: a subagent works from its brief | no: a subagent works from its brief |
| GitHub guard | yes (`Bash`, `Monitor`, `PowerShell`) | yes (`Bash`) | yes (`run_command`) | yes (`shell`); whether OpenCode runs the hook for a subagent's calls has not been tried |
| Question switch | yes: `AskUserQuestion` and `EnterPlanMode` refused while away or where nobody answers | no: Codex has no question or plan tool to refuse. While away, the start line and the host notes tell the session to ask nothing: an instruction no hook enforces | partial: `ask_question` refused while away; plan mode is a prompt prefix no hook can refuse. The hook input does not tell an unattended run apart, so the switch refuses only while away: start an unattended run with `mode` set to `away` | partial: `question` refused while away; plan mode is the `plan` agent the user selects, which no hook can refuse. As on Antigravity, the switch refuses only while away |
| Away command | yes: `/cedarloom:away` sets the state through the `UserPromptExpansion` hook | no: Codex has no prompt-expansion hook, so `$cedarloom:away` cannot set the state, and a session sees the state only at its start | partial: `/away` runs `node <plugin folder>/hooks/antigravity.mts --away [<span>\|off]`, which runs the prompt-expansion hook's logic. The model can run it too: the host notes tell it to run it only for a typed `/away` | partial: `@cedarloom-away` loads the away skill, which runs `node <plugin folder>/hooks/opencode.mts --away [<span>\|off]`, as on Antigravity |
| Away state | one machine-wide file and one file per Claude Code process in the plugin's data folder ([terminal questions](#terminal-questions)) | the mode and the machine-wide file of Claude Code's marketplace install (`~/.claude/plugins/data/cedarloom-cedarloom/ask/all.json`, under `CLAUDE_CONFIG_DIR` when set, or `$CLAUDE_PLUGIN_DATA`); no file per process | as on Codex: with a `mode` of `away` every Antigravity session stays away, and `/away off` changes nothing, since that mode is the only sign of a run nobody watches | as on Antigravity |

- Antigravity reads its manifest from `.antigravity-plugin/plugin.json`, and `agents/`, `rules/` and `hooks.json` from the plugin folder itself. So its agents and `hooks.json` sit there, the Claude Code agents sit in `claude-code/agents/`, and the plugin's own texts (working rules, worker brief) sit in `instructions/`, which no host reads as rules.
- Antigravity starts each hook through `hooks/antigravity.mts`, which maps Antigravity's hook input to the shape the scripts read, runs the script in the agent's folder and maps its answer back. A call the guard or the switch lets through gets `{"decision": "allow"}`, which leaves it to Antigravity's own permission check. At session start, a hook that fails or an agent folder that does not exist adds a warning to the session. A hook that fails lets the call through, since Antigravity has no `onFailure` block.
- OpenCode 2 loads the plugin folder itself: `package.json` (written by `host-files.mjs`) exports `hooks/opencode.mts`, which reads `opencode/plugin.json`, the start scripts, the tool scripts and the skills `host-files.mjs` writes from `hooks/claude-code.json` and the skills' front matter. The shim runs each script with the `node` of `PATH`. The away switch's start script runs at each request, so a running session sees an away change. A tool script's refusal becomes a throw in the `execute.before` hook, which refuses the call and gives the model the reason. A guard script that fails is logged and lets the call through; a question switch that fails refuses the call, as in Claude Code (`onFailure: block`). The agents carry no model while the defaults name no OpenCode candidate, so they run on the model of the session that starts them.
- Each hook checks its feature first on every host, so a feature switched off is off everywhere.
- Codex runs a plugin hook only once you trust it in `/hooks`; a change to any file of the plugin, a plugin update included, needs that again, and until then Codex runs the tool call without the hook. A Codex worker the plain or terminal runtime or Herdr starts runs your enabled hooks without that trust ([Runtime adapters](runtime-adapters.md#command)).

## Features

The plugin has one `features` block in `cedarloom.json`. Each feature switches one hook, for `scores` one count and for `judge` and `bench` one script, and what depends on it:

| Feature | Default | Switches |
|---|---|---|
| `rules` | on | the [working rules](#working-rules) added at session start, and their sections 7 and 8 to a Claude Code subagent |
| `guard` | on | the [GitHub guard](#github-guard) hook |
| `away` | on | the [terminal-questions](#terminal-questions) hook: the question-tool switch and `/cedarloom:away` |
| `scores` | on | the usage scan's count of repeated tool calls and the efficiency part of the [task score](monitor.md#task-scores); it makes no model call |
| `judge` | off | the [rubric scores](monitor.md#rubric-scores): `score.mts` grades a sample of finished jobs with a model, which spends your usage |
| `bench` | off | the [bench](#bench): `cedarloom bench run` runs workers on a suite's tasks, which spends your usage |

- The block sits in the user config (`$XDG_CONFIG_HOME/cedarloom/cedarloom.json`, `~/.config/cedarloom/cedarloom.json` when that variable is unset or not absolute), in its `repos["<owner/repo>"]` section (the local config) and in the project config (`cedarloom.json`). Each feature comes from the last layer that sets it.
- The project config may only turn a feature on (`true`): a cloned repository must not weaken a check or what you set on this machine, so the loader refuses a project `false`. Turn a feature off in the user or local config. It may not set `judge` or `bench`, which spend this machine's usage: turn them on in the user or local config.
- Each hook reads its feature first and exits silently when it is off. A working rules, monitor or guard hook that cannot load its config warns the user with the error and tells the model in a fixed line. The rules are added and the guard runs, on their defaults; the monitor records nothing and adds no mishap line. The usage scan refuses then.
- The usage scan, the watcher and `cedarloom tasks` read `scores` from the user config and the layers of the folder they run in, so a `repos` section switches it only for a scan run in that repository.
- The monitor has its own switches in the user config's `monitor` object, outside `features`. `monitor.scripts`, on by default, runs the usage scan, and with it the usage report and the task tokens, the session's repository line and the watcher's daily [mishap detectors](#mishap-log), which write to the mishap log also while `monitor.mishaps` is off. `monitor.mishaps`, off by default, adds the [mishap line](#mishap-log) to each session. Neither sits in a `repos` section or the project config: the mishap line is an instruction to every session. The usage scan refuses with a message while `monitor.scripts` is off. A user config the loader refuses is left out, so the monitor runs on its defaults then.
- The assistant, the watcher and the review agents have no switch: they run only when started.
- `/cedarloom:setup full` and `/cedarloom:setup config` set the features on every host. They ask which to turn on. The basic `/cedarloom:setup` writes no feature: a feature a layer sets keeps its value, and the default holds only where no layer sets it. The `/plugin` Configure screen shows no CedarLoom settings.
- The key `mode` (`here` by default, or `away`) sets how a session starts ([terminal questions](#terminal-questions)).

## Working rules

- With `features.rules` on, the plugin adds the working rules in [instructions/global.md](../plugins/cedarloom/instructions/global.md) to the context of each session, at `SessionStart` on startup, `/clear` and compaction (a resumed session keeps its earlier copy).
- In Claude Code, a `SubagentStart` hook adds sections 7 and 8 (Safe by default, Claims carry evidence) verbatim to each subagent: built-in, custom or another plugin's. The plugin's own agents (`cedarloom:*`) get nothing, since their definitions carry their own lines. A subagent gets no organization rules file, and on other hosts it gets no copy. Every subagent works from its brief and agent definition.
- For the full simplicity rules, the [ponytail](https://github.com/DietrichGebert/ponytail) plugin works as a companion.
- The skills name a working-rules section where they need the rule instead of repeating it.
- Before work on an issue, a session rates its confidence in what done means. When it is low, the session builds nothing and asks with a sharper issue; a worker puts that into its `question` ([Decide or ask](working-rules.md#3-decide-or-ask)).
- Simplicity first and Surgical changes name a check for each miss reviews flag most ([Working rules](working-rules.md)). A session extends code doing the job before it writes new code, and keeps one owner per value. A new language, framework or file format needs the user's yes. A session greps each name it renamed or removed.
- `/cedarloom:setup full` offers each project a `## Code` section in its `AGENTS.md`. It holds the reuse order, the layers with what each may import, naming, the stack with its build form, and the gates that check them. A line of `instructions/project.md` points code at it.
- `features.rules` set to `false` turns them off. A missing or unreadable file adds nothing and never blocks a start: the hook shows a warning that names the file (`systemMessage`) and writes it to stderr. The skills then run without the rules their texts name, the risk classes among them.
- A session with `features.rules` off gets the project's `AGENTS.md` without the working rules, and in Claude Code only where `CLAUDE.md` imports it (`@AGENTS.md`). A subagent does not always load `CLAUDE.md`, so its brief carries the project rules it needs.
- Codex, Antigravity and OpenCode run the same hook ([Hosts](#hosts)); leaving it untrusted in Codex turns the rules off there.
- An organization adds its rules to every session on a machine with `rules.extra` in the user config, the absolute path of a text file, as `{ "rules": { "extra": "/etc/acme/agent-rules.md" } }`. The hook adds the file right after the working rules, under the heading `# Organization rules`, at the tier of the project's instruction files ([Precedence](working-rules.md#precedence)). With `features.rules` off it adds neither. Keep the file outside any clone a pull request can change.
- `rules` is user config only: the project config (`cedarloom.json`) and a `repos` section that set it are refused. The hook reads `rules.extra` alone, so a user config the loader refuses for another key still adds the file.
- The working rules, the heading and the file together stay below 9,500 bytes, since Claude Code replaces a session start context above 10,000 characters with a preview ([Hooks](https://code.claude.com/docs/en/hooks)). Codex cuts this hook's text above 4,000 tokens, which a file in a dense script can reach below that size.
- The file is not added when it is missing, unreadable or too long, when `rules` is malformed, or when the user config cannot be read or is no valid JSON and names `"rules"`. The hook then warns the user with the error (on Antigravity and OpenCode in the hook log only) and tells the session, in a fixed line without the path, to do no work and have the user fix `rules.extra`. The hook asks no host to stop the session (Claude Code does not stop at session start), so that stop is an instruction.
- Every session the hook runs in gets the file: an interactive one, and a worker or scheduled run the watcher starts. A runtime that starts sessions with another environment (Herdr, Paseo, a terminal window: [Runtime adapters](runtime-adapters.md)) reads the user config of that environment.
- `cedarloom config show` names each instruction layer the hook adds and its file (`instructions` in `--json`), and the error that keeps the organization file out.

## Mishap log

- The mishap line is opt-in: `monitor.mishaps` in the user config is off by default.
- With it on, the monitor's `SessionStart` hook adds one line on startup, `/clear` and compaction: when to record a mishap and the command, `node <plugin folder>/mishap.mts add` (`list` shows the known causes, `--help` what counts and the thresholds). Subagents get no line and report to their session. While `monitor.scripts` is on, the same hook appends the session id and its repository to `sessions.jsonl` for the usage report ([Usage report](monitor.md#usage-report)).
- The log keeps one Markdown file per cause, named by its slug. A cause recorded again gets one line under `## Seen`, so the line count ranks the causes.
- The folder is `monitor.folder` (an absolute path) in the user config `$XDG_CONFIG_HOME/cedarloom/cedarloom.json`, else `$XDG_STATE_HOME/cedarloom/mishaps` (`~/.config` and `~/.local/state` when a variable is unset or not absolute).
- `mishap.mts detect` records three causes with no model call, each Seen line under the date it happened: `worker-ends-failed` (three failed ends in a row of one host and model in the watcher's `tasks.jsonl`; a done end breaks the row), `ci-job-red-on-three-pull-requests` (one CI job red on three pull requests of a repository within 7 days, by the watcher log's lines that name a pull request's failed checks) and `start-held-for-reason-other` (the [held starts](monitor.md#held-starts) of class `other`, one line per UTC day once it is over). Each run reads what happened after the last one, whose time it keeps in `mishaps-detected` in the watcher's state folder, and skips a Seen line its cause's file already holds, so a run that failed before it kept its time records nothing twice. The [watcher](watcher.md#daily-cleanup) runs it in its daily cleanup while `monitor.scripts` is on.
- `/mishaps` ranks the causes, proposes a fix for each of the top five and sets each file's `Status:` line with the date after you decide; `list --json` gives each cause's Seen dates and its Seen rate in the 28 days before and after an accepted fix. It changes nothing else.

## Terminal questions

With `features.away` on, the agent may use the question tool (`AskUserQuestion`) and plan mode (`EnterPlanMode`) until you go away. This section states Claude Code; what the switch does on Codex, Antigravity and OpenCode: [Hosts](#hosts).

- The key `mode` sets how a session starts: `here` (default) or `away`; the loader refuses any other value. Set it in the user or local config; the project config may not set it. A key in the user config looks like this:

  ```json
  {
    "mode": "away"
  }
  ```
- `/cedarloom:away` takes every session of this plugin install on this machine away at once, workers' included, and each that starts or resumes meanwhile, until `/cedarloom:away off`; `30` or `30m` (minutes), `2h` or `until 07:30` (local time, the next such time) set an end, where the away ends on its own. A span that ends before the current away, or text it cannot read, changes nothing. Each away line names the folder and process that set it. `off` typed in any interactive session, an Orca chat included, ends the away of every session, and the away the mode started that session in; a session the mode started away elsewhere stays away until `off` there. The command sets the away in any session where it expands, a headless one too (`claude -p` or a stream-json message); only an `off` in a session a person answers in ([owner questions](#owner-questions)) ends it. The hook cannot tell a prompt you type from one a host types for you: a worker's session reads as interactive too, so an `off` that reaches its prompt ends every session's away.
- While away, the `PreToolUse` hook refuses both, giving the rule as its reason: open questions with recommendations go where the task brief sends them, else into one issue per task in the project's tracker, else the report; safe, reversible recommendations are taken and the work goes on; no chat-text interviews. It does the same in a session nobody answers in ([owner questions](#owner-questions)), and when it cannot start ([`onFailure: "block"`](https://code.claude.com/docs/en/hooks#block-the-action-when-a-hook-fails)).
- `/cedarloom:away off` comes back and asks up to 5 [owner questions](#owner-questions), then says how many remain; when already here, it only asks them.
- A `SessionStart` hook starts a new process or a resumed conversation in the mode and, while away or where the entrypoint shows nobody answers (`CLAUDE_CODE_ENTRYPOINT` unset or `sdk-*`), adds the state as one line. Here, it adds the here line on a resume, compaction or fork, to correct an earlier away line, and nothing on startup or `/clear`. `/clear`, compaction and a fork keep the state. A `UserPromptExpansion` hook sets the state when a prompt's command expands ([hooks reference](https://code.claude.com/docs/en/hooks#userpromptexpansion)), so the same text in a scheduled task, a `/loop` iteration or another session's message sets nothing.
- The state is one machine-wide file (`ask/all.json`) and one file per Claude Code process (`ask/<CLAUDE_PID>.json`: the away the mode started it in, or here once `off` ended it) in the plugin's data folder, `~/.claude/plugins/data/<id>/`, one per plugin install and user account ([plugins reference](https://code.claude.com/docs/en/plugins-reference#environment-variables)). A process file it cannot read, or none where the mode is `away`, means away until off; a machine-wide file it cannot read means away until off, none means no machine-wide away whatever the mode. A session under another OS user, in a container with its own home, with another Claude Code config folder (`CLAUDE_CONFIG_DIR`) or with a copy loaded by `--plugin-dir` (its own id, `cedarloom@inline`) does not see the machine-wide file. `CLAUDE_PID` is set in the Bash tool too, so a model could change the state by writing or deleting a file.
- On Windows (untested) the hooks start `node` without a shell, so `node.exe` itself must be on the PATH: with only a `.cmd` or `.bat` shim, `/cedarloom:away` cannot keep its state.
- `disableAllHooks` turns the hooks off.

## Owner questions

An owner question waits as an issue labeled `cl:needs-human` in the repository, or as a file in the local queue, `.cedarloom/questions/<project>-<n>.md`, which no git ignore rule covers until you add one ([The local queue](questions.md#the-local-queue)). On a public repository the question is public.

| Label | Meaning |
| --- | --- |
| `cl:plan` | CedarLoom may read and plan the issue and ask on it; no work starts |
| `cl:needs-human` | a question waits for the owner |
| `cl:deferred` | parked by the owner: it does not start and the question queue skips it |
| `cl:follow-up` | found during other work and reported by workers, reviewers and jobs; you choose whether it starts |
| `cl:triage` | filed through the issue template; read it before adding another label |

Rejected work is closed as not planned, with no label. `/cedarloom:setup` lists the labels the repository lacks and creates the ones you approve.

`/cedarloom:away off` asks in batches this repository's `cl:needs-human` issues, then the local queue, where it writes the answer line. No hook input tells a typed command from a piped one, so `off` changes nothing outside `default`, `acceptEdits`, `plan`, `auto` and `bypassPermissions` mode, or where `CLAUDE_CODE_ENTRYPOINT` is unset or starts with `sdk-` (Agent SDKs and `claude -p`; a TypeScript SDK or `claude -p` child of an IDE session keeps its value): there the question tool and plan mode stay refused.

## GitHub guard

The GitHub guard keeps the owner's GitHub steps out of every session with `features.guard` on, subagents included, on each [host](#hosts). Its `PreToolUse` hook for the shell tools refuses these `gh` calls and names what it refused:

- Merges outside the merge path: `gh pr merge`; a `gh api` write to `pulls/<n>/merge`, `merges` or a review's `dismissals`; the GraphQL mutations `mergePullRequest`, `mergeBranch`, `enablePullRequestAutoMerge` and `dismissPullRequestReview`. The [watcher](watcher.md) merges through its own merge step; no hook sees its `gh` child processes.
- Releases: `gh release create` (also `new`), `edit`, `delete`, `upload` and `delete-asset`; `gh workflow run`; a `gh api` write to `releases` or a `dispatches` endpoint.
- GitHub admin operations: `gh repo edit`, `delete`, `archive`, `unarchive` and `rename`; `gh repo deploy-key add` and `delete`; `gh secret` and `gh variable` writes; a `gh api` write to the repository itself or its transfer, branch protection, rulesets, collaborators, invitations, webhooks, deploy keys, environments, secrets, variables, Actions permissions, Pages or security settings, and to an organization's settings, members, teams, webhooks, rulesets, secrets and variables; the GraphQL mutations that change branch protection rules, rulesets or the repository.
- The gh token: `gh auth token`, `login`, `refresh`, `logout`, `switch` and `git-credential`, and `gh auth status` with `-t` or `--show-token`. `gh auth status` alone passes.

One dispatch passes in Claude Code and OpenCode: a tool command that is exactly `gh workflow run <file> --ref <branch>` (or `--ref=<branch>`), for a `<file>` on the `dispatchWorkflows` list of the user or local config ([Config](watcher.md#config)). The command holds no other option, no other command and no character a shell expands. `<branch>` is a branch of `origin` that this clone has fetched or pushed, no tag of that name exists here, and it is neither `HEAD` nor a name that starts with `refs/`, `heads/`, `tags/` or `remotes/`. It differs, ignoring case, from the default branch: the existing branch of `origin` that `origin/HEAD` names. The clone has one remote, `origin`, and no `gh repo set-default` choice other than `origin`. The hook's environment sets none of `GH_REPO`, `GH_HOST`, `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS`, and each folder the hook input names (`cwd`, OpenCode's `workdir`) is the hook's own. Any other dispatch, or a check that fails (no `origin/HEAD`, git missing or failing), is refused; so is every dispatch in Codex and Antigravity, whose hook input does not name the folder the command runs in. A clone without `origin/HEAD`, such as one the watcher makes, needs `git remote set-head origin -a` first. `origin/HEAD` is local: after the default branch is renamed on GitHub, it and an unpruned branch of the old name stay until `git remote set-head origin -a` and `git fetch --prune`. The dispatch runs the workflow file as it is on that branch, so a listed workflow runs whatever the branch puts in it.

A `gh api` call is a write when its method (`-X`, `--method`) is not GET, or when it sends fields (`-f`, `-F`, `--input`) without a method. The owner takes each refused step on GitHub.

A call that only prints help passes: `gh help <command>`, and a refused call with `--help` or `-h` as its own word, before `--`, without `--help=` and not right after an option, a word holding `<` or `>` or a word the shell fills in. Under `gh auth` and `gh repo edit` only `--help` counts, since there `-h` is `--hostname` or `--homepage`.

- The hook splits the command at `;`, `&`, `|`, parentheses, newlines, backticks and `$(`, reads quoted words whole, and reads a substitution inside double quotes and each here-document line as a command too. Here-document bodies are data where every command of the line is one that runs no file or text it is given: `cat`, `tee`, `gh`, `git` (without `-c` or `--config-env`), `jq`, `node`, `python`, `python3`, `cd`, `mkdir`, `echo`, `printf`, `true`, `false`, `test`, `ls`, `rm`, `mv`, `cp`, `touch`, `chmod`, `head`, `tail`, `wc`, `grep` and `diff`, named without a path, with no assignment before it and no option on a wrapper (`sudo tee` is one, `sudo -u x tee` is not); of an unquoted body it then reads only the substitutions (`$(`, `${`, backticks). Bodies stay commands where the line also has a parenthesis, a backtick, `$(` or a `${` other than `${name}` outside quotes, or a substitution inside double quotes holding a quote, a backslash, a backtick, `#`, `<<` or `case`; where a delimiter holds more than letters, digits, `_`, `.` and `-` or is written with `$'` or `$"`; or where a row of an unquoted body ends in a backslash. The same holds inside a substitution in double quotes when the line around it has none of these, and every shell reading agrees; a text read again (`sh -c`, `eval`) reads every body as commands. It takes each redirection and its target out of the command, also `2>&1`, `&>`, `>|`, `{name}>` and one written against a word (`merge>x`). It reads descriptor digits, `{name}>`, `&>` and zsh's `>!` as bash 4 or later, bash 3.2, zsh, ksh93 and dash each do, and refuses a call that any of these readings refuses. It reads `gh` after env assignments, shell keywords (`do`, `then`, `{`) and the wrappers `env`, `command`, `exec`, `builtin`, `nohup`, `nice`, `stdbuf`, `watch`, `sudo`, `time`, `timeout` and `xargs`, and reads the text of `sh -c` (also `bash`, `zsh`, `dash`, `ksh`, `pwsh -Command`), `env -S`, `watch`, `eval` and `Invoke-Expression` again. It also reads a gh call as gh finds its subcommand: an option before the subcommand takes the next word as its value. It splits PowerShell commands by shell rules, so a backslash before a closing quote can hide what follows.
- It fails open: it refuses only what it recognizes, and every call passes when the hook cannot start or fails. A config it cannot load fails closed: the guard runs as if `features.guard` were on, lets no dispatch through, warns the user with the error and adds to each refusal that its config did not load.
- It stops a session that forgets, not one that works around it: a gh or shell alias, a script run by another tool call, an interpreter's own code (`node -e`, a here-document fed to `node` or `python`), a word the shell or `xargs -I` fills in (`gh $c merge`), a GraphQL query from a file, a quoted here-document piped into a shell, or text typed into another terminal. It refuses no `git push` and no `gh api` write to `git/refs`, and no review post: under one gh login any session can post an approval, so required checks and the sensitive paths are the hard gate. The binding layer is the repository's rulesets on GitHub (pull requests and checks required on the default branch, release tags protected) and who holds the gh login.

## Model map

Every CedarLoom caller takes a subagent's or a started session's model and effort from one map of three roles: the workflow's subagents, its reviewers and the workers the watcher starts.

```sh
node plugins/cedarloom/skills/workflow/config.mts [<project path> | [--repository <file>] [--repo <owner/repo>]] [--json]
```

| Role | Default | Runs |
|---|---|---|
| `build` | `frontier` | a session CedarLoom starts to build and fix, such as a worker; a session you start builds on your own model |
| `review` | one reviewer, `frontier` | the reviewers of a change and the docs pass's analysts ([Reviewers](#reviewers)) |
| `light` | `standard` | research |

Each role takes a grade (balanced) or a candidate list (strict):

- Balanced: a grade is `frontier`, `standard` or `fast`. The grade table below maps it to a model and effort per host, and the role's candidates are its row on each host of the user config's `hosts`, in that order (`["claude"]` by default). Equal grades on several hosts leave the choice of host to the watcher, which starts a worker on the host with the most room. It leaves the first host only for a lead of at least 10 points, and equal rooms keep the `hosts` order ([Worker cap](watcher.md#what-it-does)).
- Strict: a candidate list names each model and effort, first one first.
- The full setup asks for balanced (the default) or strict; the basic setup writes balanced. Balanced writes each role's grade and the selected hosts whose model lists hold their grade rows as `hosts`. Strict writes each role as a candidate list: its current candidates, then its grade's row on each such host it lacks. A list that no grade's Claude row reaches stays a list in both modes.

| Grade | `claude` | `codex` | `antigravity` |
|---|---|---|---|
| `frontier` | `opus` `high` | `gpt-6.2-sol` `high` | `gemini-4-neon-high` |
| `standard` | `sonnet` `medium` | `gpt-6.1-terra` `medium` | `gemini-4-hydrogen-high` |
| `fast` | `haiku` `medium` | `gpt-6-luna` `medium` | `gemini-4-hydrogen-medium` |

- The Codex and Antigravity rows are the models each vendor places in the tier of the Claude row: [Codex models](https://learn.chatgpt.com/docs/models), [Gemini 4 in Antigravity](https://antigravity.google/blog/gemini-4-neon-in-google-antigravity/). Each vendor's top model (GPT-6.2 Astra, Gemini 4 Carbon) ranks above Opus, so no row names it. The Antigravity row names Gemini models, though Antigravity also lists Claude ones.
- The user config's `grades` replaces rows one by one, such as `{ "grades": { "codex": { "fast": { "model": "gpt-6.1-sol", "effort": "medium" } } } }`; a row is checked as a candidate of its host, without `host`. Its `hosts` is a list of `claude`, `codex`, `antigravity` and `opencode`, each once and `claude` among them, each with a row of every grade (OpenCode has none by default). `hosts` and `grades` are user-only. Where a host's list can be read, a row of a host in `hosts` that names a model the host does not list refuses the user config.
- Critical work runs each reviewer on the session's host and the verifier at effort `high`, or its own when higher. No default runs at `xhigh` or `max`; a role reaches them only by its configured effort.

- It prints the hosts, each role's grade and candidates in order with the layer that set it, the reviewers and the verifier, then the [watcher](watcher.md#config)'s settings; `--json` prints `{ files, hosts, grades, models, verifier, features, mode, merge, sensitivePaths, hotFiles, trustedAuthors, dispatchWorkflows, alerts, daysKept, pluginHost, usage, maxWorkers, maxOpenPullRequests, workerPermissionMode, workers, runtime, terminalCommand, containerEngine, worktreesBesideClone, scheduleHours, sessionHours, resumeOnReply, readyIssues, priority, schedules, scoring, limits, watch, instructions }`, where `limits` is the repository's watcher limits ([Limits per scope](watcher.md#limits-per-scope)) when `--repo` names it, else `null`.
- It reads four layers, later ones overriding earlier ones role by role (the reviewers: [Reviewers](#reviewers)):
  1. `default`: `plugins/cedarloom/skills/workflow/models.json`.
  2. `user`: the user config `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config/cedarloom/cedarloom.json` when that variable is unset or not absolute, [XDG base directory spec](https://specifications.freedesktop.org/basedir-spec/latest/)), its top-level `models`.
  3. `local`: the local config, `repos["<owner/repo>"].models` of the user config. The project's owner/repo comes from `--repo`, else from its `origin` remote (in a fork's clone, the fork), read as gh reads it: an `https`, `ssh` or `git` URL or `[user@]host:path` on github.com or `GH_HOST` (an ssh alias of it included), whose path is exactly `owner/repo` (a `.git` suffix dropped). Names match without case. A project without such an origin has no local layer. With a `repos` section the lookup runs git, and a git that fails otherwise refuses it.
  4. `project`: the project config, `cedarloom.json` in the working tree, or the `--repository` file (`-` reads it from stdin), and none without either.
- The user config holds `$schema`, `models`, `hosts`, `grades`, `repos` (each entry `{ models, features, mode, merge, sensitivePaths, hotFiles, trustedAuthors, alerts, resumeOnReply, daysKept, readyIssues, schedules, dispatchWorkflows, scoring }`), `monitor` with the monitor's switches ([Features](#features)) and the [mishap log](#mishap-log)'s folder, which `mishap.mts` reads and checks alone, `rules` for the organization's [working rules](#working-rules) file, `features`, `mode` and `scoring` ([Rubric scores](monitor.md#rubric-scores)), and the watcher's `merge`, `sensitivePaths`, `hotFiles`, `trustedAuthors`, `alerts`, `resumeOnReply`, `daysKept`, `readyIssues`, `schedules`, `dispatchWorkflows`, `pluginHost`, `usage`, `maxWorkers`, `maxOpenPullRequests`, `workerPermissionMode`, `workers`, `runtime`, `terminalCommand`, `worktreesBesideClone`, `scheduleHours`, `sessionHours`, `watch`, `notify` and `containerEngine` ([Config](watcher.md#config)). Any other key, a `repos`, `watch.repos` or `watch.owners.<login>.repos` key or `watch.paused` entry that is not `owner/repo`, a `watch.owners` key that is no GitHub login, a `watch` entry's `priority` other than `high`, `normal` or `low`, an `enabled` other than `true` or `false`, a `maxWorkers` or `maxOpenPullRequests` out of its range, or one repository or owner named twice in one of them is refused.
- The project config holds only `$schema`, `models`, `features` (each only `true`), `priority` (`high`, `normal` or `low`, which only lowers the `watch` entry's: [Start order](watcher.md#start-order)), `merge`, `sensitivePaths`, `hotFiles`, `trustedAuthors`, `alerts`, `resumeOnReply`, `readyIssues`, `schedules` and `limits`, and `//` comment keys. Any other key, at the top level or inside a setting (such as a new feature switch), is a setting of a newer plugin version or a stale one: it is ignored and named by its path, as `features.newSwitch`. The command prints it (`ignored` in `--json`), the SessionStart hook warns of it and the watcher logs it once per repository and plugin version. Update the plugin for a newer setting, or remove a stale key. A wrong value of a known key is refused, naming the file and the key. In `readyIssues` and `schedules` it may only switch off, raise a run's `merges.count` and name a later or rarer `time.at` than the layers before it; any other value there is refused ([Config](watcher.md#config)). A `limits` value counts only where it is below the repository's limit the user config gives. `mode`, `daysKept`, `dispatchWorkflows` and `scoring` belong in the user or local config, and `hosts`, `grades`, `pluginHost`, `usage`, `maxWorkers`, `maxOpenPullRequests`, `workerPermissionMode`, `workers`, `runtime`, `terminalCommand`, `worktreesBesideClone`, `scheduleHours`, `sessionHours`, `watch`, `notify`, `containerEngine` and `rules` are user-only.
- The lists `trustedAuthors`, `sensitivePaths` and `hotFiles` add up over the layers: a repository layer adds entries and never removes one ([Config](watcher.md#config)).
- `models` holds only `build` and `light`, each a grade or a candidate list, and `review` ([Reviewers](#reviewers)). Any other key is refused, except in the project config, which ignores it.
- A candidate list is a non-empty list of `{ host, model, effort }`, first one first: in order of preference. A single object is refused. Each layer that sets a role replaces its grade or whole list, except that the project config keeps the candidates of the layers before it on each host its grade or list does not name, after its own. An effort below `medium` is refused on every host.

  | `host` | `model` | `effort` |
  |---|---|---|
  | `claude` | `haiku`, `sonnet`, `opus` or `fable` | `medium`, `high`, `xhigh` or `max` |
  | `codex` | a model name Codex's `model/list` gives | `medium`, `high` or `xhigh` |
  | `antigravity` | a model slug `agy models` gives, not ending in `-low` or `-minimal` | none: the slug names it |
  | `opencode` | `provider/model`, such as `anthropic/claude-sonnet-5-5` | optional: a variant of the model other than `low` or `minimal` |

- A Codex or Antigravity model name is letters, digits, `.`, `_`, `:` and `-`. Where its host's list can be read at load (`agy models`, or `model/list` of `codex app-server`, each from an absolute folder of `PATH`, run in your home folder, within 15 seconds), a model the host does not list is refused; where it cannot, or it is empty, the name is taken as it is. The command and the SessionStart hook check it; the hooks that read only the features do not, as they run on every tool call.
- An OpenCode model is a provider and a model name of letters, digits, `.`, `_`, `:` and `-` around a `/` (the model name may hold more `/`), and its variant is letters, digits, `.`, `_`, `:` and `-`. OpenCode's list is not read, so the name is taken as it is.
- Only the user and local config name a Codex, Antigravity or OpenCode candidate, and only the user config names `hosts`. The project config names grades and Claude candidates only: another host's model names have no rank, and a cloned repository must not send code to a host you did not choose. Without `hosts`, a grade runs on Claude alone, so a user config that names no other host runs Claude Code only.
- On each host a graded role runs its grade's row there, read from the table without usage, and a role with a list its first candidate on that host, else the host's default model: the session passes that model when it starts a subagent, as in Claude Code. The generated Codex, Antigravity and OpenCode agents carry their role's default row or first default candidate on their host, else none, so they run the host's default. A session you start keeps its own host. The watcher starts a worker on the `build` candidate its [worker cap](watcher.md#what-it-does) picks by room, among those whose host runs in `workerPermissionMode` (Codex and Antigravity: `auto` or `bypassPermissions`; OpenCode runs no worker), and a scheduled run on its first Claude candidate ([Runtime adapters](runtime-adapters.md#command)).
- Each file it reads by path is a regular file of at most 1,000,000 bytes, a link to one included; any other file is refused. Piped input goes through `--repository -`.
- The watcher passes `cedarloom.json` as it reads it from the default branch, piped to `--repository -`, and the project's `--repo`, so a local edit or another checked-out branch does not change its lookup.
- A repo layer (`local` or `project`) may raise `build` or `light` but not lower it: each of its Claude candidates, a grade's by its Claude row, ranks at least the first Claude candidate the layers before it give. Rank: the model first (`haiku`, `sonnet`, `opus`, `fable`), then the effort (`medium`, `high`, `xhigh`, `max`). So a project `standard` under the default `frontier` is refused.
- A refused file exits 1 with each error, the file that holds it and the key.
- `--hook` prints the plugin's SessionStart hook output as JSON: a line with the roles, the reviewers and the verifier for the session's context. `--host codex`, `--host antigravity` or `--host opencode` names each graded role's row on that host, else its first candidate there, else the host's default model, and each reviewer as [Reviewers](#reviewers) picks it. That host's notes (`hosts/<host>.md`, `claude` without `--host`) follow the line. A refused user config or project config does not fail the session: the hook names the file and its first error, cut at 300 characters, in a warning to you (`systemMessage`, [hooks reference](https://code.claude.com/docs/en/hooks#json-output)), leaves that file out and exits 0. The session's context gets only a fixed line that the file was left out, never the file's text. Leaving out the user config also leaves out its local config. The other modes and the watcher still refuse the file. A project config with only ignored keys against it is not left out: the warning names those keys: a newer version's setting needs a plugin update, a stale key its removal.
- The plugin's Claude Code agent files carry their role's default `model` and `effort`: `review` on `review`; `research` and `recheck` on `light`; `verify`, which checks research answers a critical change builds on, on the verifier at effort `high`. The skill lint refuses a literal model value (`--model opus`, `model: opus`, `"model": "opus"`, model `` `opus` ``, a model name next to an effort level) in the plugin outside the defaults file, the resolver, the schema, the agent files, tests and evals.

### Reviewers

`models.review` holds a grade, one reviewer on it, or a non-empty list of reviewers. Each reviewer reviews the same diff in step 3 of the workflow and in the critical flow's completion check, and they are the docs pass's analysts (two instances of a single one; a Claude analyst is a general subagent on its model and effort).

| Reviewer | Runs |
|---|---|
| a grade, such as `"frontier"` | its row on the session's host, or another enabled host's row with a read-only run line (Codex), each as a candidate below. The other host takes the review when its usage room leads the session host's by at least 10 points, the build role's rule ([Worker cap](watcher.md#what-it-does)), or on equal room, as a vendor other than the builder's. A smaller lead, or a room unknown, keeps the session's host. The hook reads the usage only for a grade with both, so its SessionStart line names the pick. Without a row on the session's host, its first candidate that runs there |
| a candidate list, such as `[{ "host": "claude", "model": "opus", "effort": "high" }]` | its first candidate that runs on the session's host: one on that host as a fresh `cedarloom:review` subagent with its read tools (on a host without the plugin's agents, a general subagent briefed with its lines), one effort step higher in the critical flow; or a Codex one elsewhere by its run line, `codex exec --sandbox read-only --skip-git-repo-check -m <model> -c model_reasoning_effort="<effort>" -` ([Codex CLI reference](https://developers.openai.com/codex/cli/reference)). With neither, a review subagent on the host's default model. |
| `{ "command": "<command line>" }` | `test -r review.txt && cat review.txt \| sh -c '<command line>'` |

- A command line is one line of at most 1,000 characters, not only spaces.
- A host gets a run line only where it cannot leave the run read-only. An Antigravity candidate runs only in Antigravity, an OpenCode one only in OpenCode. Another tool runs as a `command` entry, read-only as far as your command line makes it.
- Every reviewer that runs by a run line runs in a new, empty temporary folder that holds the brief and then the diff in `review.txt`, and prints its findings. Its `run` line in `--json` is the command the session runs. A `command` reviewer's run line pipes `review.txt` into `sh -c` and runs as printed; without the file it exits 1. A Codex candidate's run line gets `review.txt` as its stdin. The folder keeps the repository's own tool settings out of the run but is no sandbox: a `command` runs with your permissions.
- Findings come in one format: id, file and line, severity, evidence, proposed change. The session drops duplicates, checks each finding at its file and line, and takes or rejects it with a one-line reason. The report and the pull request body list them per reviewer.
- A reviewer whose tool is missing, logged out or out of quota, or whose run exits non-zero, stops the flow, which asks you, naming the reviewer and its error. An unattended worker writes that as its question ([result file](runtime-adapters.md#result-file)).
- Layers: the user config's `review` replaces the default reviewer. The local config and the project config add reviewers after it, each reviewer once, and never remove one.
- Trust: a `command` entry and a Codex, Antigravity or OpenCode candidate come only from the user config or its local config. The project config adds reviewers of grades or Claude candidates only, so a cloned repository can neither run a command nor send code to a host you did not choose. The loader refuses anything else, naming the file and the key.
- The verifier, the model and effort of the critical flow's recheck and of `verify`, is the strongest Claude candidate of the reviewers. While only the project config names a Claude candidate, the default reviewer's count too, so that file can raise the verifier, never lower it. On another host the verifier runs on the host's default model.

A Claude reviewer, and a reviewer that prefers Codex, then Claude, in the user config:

```json
{
  "models": {
    "review": [
      [{ "host": "claude", "model": "opus", "effort": "high" }],
      [
        { "host": "codex", "model": "gpt-5-codex", "effort": "high" },
        { "host": "claude", "model": "sonnet", "effort": "high" }
      ]
    ]
  }
}
```

## GitHub texts

Agents write GitHub texts as field values; one script fills the template of the text's kind, lints it and writes the file for `--body-file`.

```sh
node plugins/cedarloom/skills/workflow/text.mts <kind>                          # the kind's fields and limits, as JSON
node plugins/cedarloom/skills/workflow/text.mts <kind> <fields file> <out file> [--issue <issue body file>] # fill, lint, write
node plugins/cedarloom/skills/workflow/text.mts check <file> [<template file>] [--issue <issue body file>]  # lint a text from a project's own template
node plugins/cedarloom/skills/workflow/text.mts template <pr|issue> <owner> <out file>  # write the template a pull request or work issue starts from
node plugins/cedarloom/skills/workflow/text.mts ready <file> [--red-first]        # check an issue body against the rules of a ready spec
```

- Kinds: `goal` and `bug` (issues), `pr`, `review` (findings or the answers to them), `comment` (item comments and reports), `question` (the question tool and an item ask, as JSON with both forms), `release`.
- Each kind opens with its summary: the result, decision or request. Then come what changed and why, the evidence, open points and reference detail.
- The `comment` and `review` kinds take `agent`: `yes` for a comment posted under the owner's login, which then ends with the agent line.
- `check` skips each line that the template file also holds: that text is the project's. A template with an empty closing line (`Closes #`) needs the text to fill it as `Closes owner/repo#number`, or say `None`.
- The `pr` kind's `closes` is required: the task's issue as `owner/repo#number`, or `none` for a task without one.
- The `pr` kind's optional `done` holds one row per Done when item of the task's issue: `met` or `not met`, the item and its evidence, rendered under `## Done when`. With `--issue`, a `pr` fill and `check` exit 1 when the done rows, `done` or the list items of the text's Done when part, are not as many as the issue's Done when items, naming both counts. `--issue` goes with no other command.
- `ready --red-first`, run in a clone and once the rules pass, runs each done item's check with `/bin/sh` in a detached worktree of `origin/HEAD` as last fetched, in order, and removes the worktree after. It exits 1 when every check passes there, since the body then describes work already done, and 0 at the first check that fails. A check that keeps existing behavior may pass. A check over 60 seconds is stopped with the processes of its group and exits 1 as too slow. Its git calls run without hooks and refuse a clone whose own git config sets a command, as the watcher's do. A check gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR` and `TZ` from the environment, and no input or terminal. It runs the commands of the issue body, which its author can edit after the label: run it only on a body you trust, or in a sandbox. The watcher never passes the flag.
- `template`, run in the checkout's root, writes the repository's own template: for `pr` a `pull_request_template.md` in `.github/`, the root or `docs/`, for `issue` `.github/ISSUE_TEMPLATE/work.md`, either in any case. Without it, it reads the owner's default from the same places of `<owner>/.github` through `gh api`. It never reads a template through a link, at the file or a folder of the checkout. An issue template's YAML front matter is left out. The written file is the run's copy: read it once per run. Exit 1 writes nothing and prints why: no template, the repository's own issue templates without `work.md`, or a failed read with gh's message; the agent then writes the kind. A closing line left as `Closes #` fails even with a `None` elsewhere.
- Exit 0 of a fill or `template` writes the file and prints its path (`template` adds where it came from); it never writes through a link at the out file itself. Exit 0 of `check` writes nothing. Exit 1 prints one line per problem and writes nothing. Exit 2 is a usage error or a file it cannot read.
- The lint refuses:
  - a missing or unknown field, a list outside its item range, a value over its word limit;
  - AI attribution, an em dash, an emoji or emoticon;
  - a `#number` without `owner/repo` before it;
  - a sentence of at least 6 content words said again word for word (case, spacing and closing punctuation aside).
- The lint warns, on a `warning:` line that changes no exit code, about two sentences of at least 6 content words that share 80% of them: the same fact twice, or two opposite facts ("grants", "denies").
- Word counts skip code blocks; a code span or a URL counts as one word.
- The goal kind also refuses a filled text over 200 words (its headings count) and a Done when item without `Check:` and a command in a code span.
- `ready` checks an issue body, from the goal kind or a project's template, against the rules of a ready spec ([0007](decisions/0007-specs-checked-once-when-written.md)). It refuses a Size other than `S` or `M`, over 200 words as the lint counts them, Done when items other than 1 to 4 or one without `Check:` and a command in a code span, a line outside code, headings and tables aside, ending in `?` (an open decision) and an HTML comment (`<!--`) outside code. Exit 1 prints one line per problem.
- The question kind also refuses a question over 140 characters and a `where` that names the thing by an ID alone. It refuses an issue, commit or task ID in the question or an option label.

## Review threads

Sessions and the watcher's follow-up workers read, answer and resolve review threads through one script, run from a clone of the repository (gh picks the repository from it, or from `GH_REPO`).

```sh
node plugins/cedarloom/skills/workflow/threads.mts list <pr>                     # the unresolved threads, as JSON
node plugins/cedarloom/skills/workflow/threads.mts reply <pr> <comment id> <file> # post the file's text as a reply
node plugins/cedarloom/skills/workflow/threads.mts resolve <thread id>...         # resolve threads
```

- `list` prints each thread by its opening comment: `id` (the thread), `comment` (the comment id `reply` takes), `path`, `line` (GitHub's thread line, which may be null), `outdated`, `author` (an app as `<slug>[bot]`), `bot`, `url`, `body`. The watcher reads the threads with the same query.
- `reply` ends the text with the agent line, once, and prints the reply's URL.
- Exit 2 is a usage error or a reply file it cannot read; a failed gh call exits 1 with gh's message.

## Switch off per project

Every switch except the features and one environment variable is a Claude Code setting: in `.claude/settings.json` it holds for everyone in the project, in `.claude/settings.local.json` for you alone, and managed settings override both ([Settings files](https://code.claude.com/docs/en/settings)). A rule denied at one level cannot be allowed at another ([Permissions](https://code.claude.com/docs/en/permissions)).

- A feature: `features.rules`, `features.guard`, `features.away`, `features.scores`, `features.judge` and `features.bench` in the user or local config ([Features](#features)); the project config only turns a feature on. The monitor: `monitor.scripts` and `monitor.mishaps` in the user config.
- The plugin: `"cedarloom@cedarloom": false` under `enabledPlugins` removes all skills, agents and hooks of CedarLoom in the project ([`enabledPlugins`](https://code.claude.com/docs/en/settings-reference)).
- A copy loaded with `--plugin-dir` has its own key, `cedarloom@inline`, which the `@cedarloom` key does not reach. With only `"cedarloom@inline": false` the installed copy loads instead; set both keys to `false` to remove the plugin ([CLI reference](https://code.claude.com/docs/en/plugins/cli-reference)).
- The `workflow` skill: `Skill(cedarloom:workflow)` blocks the skill by its plugin name, `Skill(skill:workflow)` by any of its names ([Restrict Claude's skill access](https://code.claude.com/docs/en/skills)). It is the only skill of the plugin the model can call on its own. `/cedarloom:research` loads it first and stops when that load is refused.
- The typed entries `away`, `spec` and `research` set `disable-model-invocation: true`: the model cannot call them through the Skill tool, but typing the slash command still starts each, and a `Skill` deny rule does not stop that. Switch them off with `enabledPlugins`, or `away` with `features.away`; the `workflow` skill deny stops `research`, not `away` and `plan`.
- One agent: `Agent(cedarloom:<agent>)`, with the agents `recheck`, `research`, `review` and `verify` ([Subagents](https://code.claude.com/docs/en/sub-agents)). A denied call comes back to the model as a tool error naming the rule; a headless run does not list it in `permission_denials`.

## Bench

`cedarloom bench run [<suite>] [--k <n>]`, run in a clone, runs the plugin's `bench.mts`. It runs each task of the suite in each of its configurations `k` times (3 by default) and prints a matrix of tasks by configurations. It needs `features.bench`, which only the user or local config turns on: every run is a worker that spends your usage.

- The suite is a JSON file (also valid YAML 1.2), a path from the current folder, by default the file `suite.json` in the repository's `bench` folder. It uses the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec) names: `name`, `configurations`, `tasks` and an optional `tokenCap` (2,000,000 by default). Each task holds `title`, `prompt`, `successCriteria` (its checks, shell commands), `startingRepoRefs` (one commit of the repository) and optional `tags`. The bench refuses a suite with a wrong or missing field, naming each.
- A configuration is `host`, `model`, optional `effort` and `variant`. The host is `claude` alone: Claude Code streams each message's tokens, which the cap needs. The variant `full` (the default) runs Claude Code with the settings a plain runtime worker gets (CedarLoom and the user config's `workers.plugins` on, every other plugin off), your user config and `workerPermissionMode`. Unlike the plain runtime, it does not resume a session that ended with a running subagent. Each other variant switches off one layer and keeps the rest: `no-ponytail` drops the ponytail plugin from `workers.plugins`, `no-rules` sets `features.rules` to `false` in the run's user config, and `no-review` asks the worker in its prompt to skip the workflow's review and fix steps, which nothing enforces.
- Before the first run, the bench checks what would stop a run: each configuration against `workerPermissionMode`, `no-ponytail` against a `workers.plugins` that names no ponytail plugin, each task's commit, and `no-rules` by the config loader on each task commit's `cedarloom.json` under the no-rules user config: one the loader refuses, or one that turns `features.rules` on, stops the suite there.
- Each run starts in a new temporary clone of the task's commit. Its `origin` is a local bare repository holding only that commit's history, so a push stays local; the prompt also asks for no pull request and no GitHub call. The worker gets the task's `prompt` after a fixed preamble. Its config folder (`XDG_CONFIG_HOME`) links every entry of yours but `cedarloom`, whose `cedarloom.json` is your user config as the variant sets it. A local config of your repository does not apply there, as the clone's origin is no GitHub repository.
- The bench counts the run's tokens (input, output and cache writes, as the watcher's usage cap does) from Claude Code's streamed messages. A run past the suite's `tokenCap`, or after 60 minutes, is killed with its process group and counts as unsolved without its checks. A run whose Claude Code ends with an error result or prints no result, at a usage limit or signed out, is recorded with its `error`, left out of the matrix, and stops the suite. Any other run then runs each check with `/bin/sh` in the clone, in its own process group, with only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR` and `TZ` and a limit of 10 minutes each, and is solved when each exits 0. The clone goes after the run. SIGINT or SIGTERM kills the running worker or check, records nothing of that run, removes its clone and stops the suite; so does an error while a run is set up, such as a failed clone.
- Each run appends one line to `bench.jsonl` in the CedarLoom state folder (`$XDG_STATE_HOME/cedarloom/`): `at`, `suite`, `task`, `configuration`, `run`, `solved`, `capped`, `timedOut`, `error`, `checks` (each check's exit status, `null` when stopped), `account` (the hashed Claude account, as the usage scan names it), `tokens` and `wallMs`.
- A cell of the matrix reads `<solved>/<k> <tokens>t <time>s`: the solved runs, the tokens per solved task (the cell's tokens over its solved runs; `-` with none solved) and the mean wall time of a run. Under the matrix, one line per cell gives its pass@k (1 when any run solved the task), its pass^k (1 when every run did), the tokens per solved task by host and account, and the wall time. A suite that stopped prints both for the runs it finished and exits 1 with the reason.

### Suites from finished tasks

`cedarloom bench add`, `remove`, `list` and `suggest` build suites from merged tasks. None needs `features.bench`: they spend no usage. Each suite is one file, `<name>.json`, in a suite folder: yours is `$XDG_CONFIG_HOME/cedarloom/bench/` (`~/.config` when the variable is unset or not absolute), a repository's is `.cedarloom/bench/` in it, refused when `.cedarloom` or that folder is a link. `bench run` takes a suite file's path.

- `cedarloom bench add <owner/repo#n> [--suite <name>] [--scope user|project]` reads the issue from GitHub with `gh` and adds it to the suite (`default` unless named; `user`, your folder, unless `--scope project`). The task's `title` is the issue as `owner/repo#n`, its `prompt` the issue body, and its `successCriteria` every `Check:` command of its Done when items. Its `startingRepoRefs` holds the base commit of the newest merged pull request of the issue's repository that closes it. Its `tags` are `kind:<type>`, the conventional type of the issue title (else of that pull request's title), and `size:<size>` from the body's Size line.
- `bench add` refuses an issue without a `Check:` command, or without a merged pull request that closes it, naming each reason, one the suite holds already, and one of another repository than the suite's tasks: `bench run` starts each task at a commit of the repository it runs in. A new suite gets one configuration: the build role's Claude model and effort in the `full` variant. `bench run` runs the checks as shell commands, so `bench add` prints them; read them before a run.
- `cedarloom bench remove <owner/repo#n> [--suite <name>] [--scope user|project]` takes the task out of the suite. A suite keeps one task at least: to drop its last task, delete the suite file.
- `cedarloom bench list` prints each suite of your folder and of the current repository's, with each task's title and tags. A suite file the bench refuses is named with its reason, and the command exits 1.
- `cedarloom bench suggest` reads the merged tasks with an issue from the watcher's [task records](monitor.md#task-records), and their issues from GitHub. It prints those `bench add` would take, sorted by kind and size: `TRIES` reads `one` for a first try (one build or fix worker and no follow-up or conflict round, as `firstTryRate` counts it) and `several` otherwise. It writes nothing. A repository whose issues it cannot read is named on stderr with the reason, and the command exits 1 after printing the rest.

## Code Mode (optional)

[Code Mode](https://code.claude.com/docs/en/code-mode) is an experimental, default-off Claude Code feature in which Claude writes JavaScript that makes several tool calls in one step; it may change or be removed in any release.

- It needs Claude Code at the [minimum version](../README.md#requirements) on the native build, an interactive terminal session and a supported model; its [requirements](https://code.claude.com/docs/en/code-mode#requirements) list the models and the settings that block it.
- Turn it on: set `"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "1"` in the `env` block of `$HOME/.claude/settings.json`; Claude Code ignores it in a project's settings. A Code Mode session resumes only with it on.
- The hooks of the plugin keep working: each tool call the code makes still reaches the `PreToolUse` hooks, and a hook that fails or times out refuses that call.

## Untrusted input

The [watcher](watcher.md) passes workers only issue and pull request text by trusted authors: the repository owner, the config's `trustedAuthors`, and members or collaborators with `admin` or `write` on the [permission endpoint](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user); a failed lookup passes nothing.

| Text | How it reaches an agent |
|---|---|
| Issue title, body and comments | the watcher writes a build worker's trusted thread into the brief's `Thread:` block in code (`watcher/ready.mts`), counts the comments left out, and starts nothing for an issue whose body's author is not trusted; `pipeline/issue.mts` decides whose text counts the same way for the pipeline's issue step. A body or comment with the line `<!-- cedarloom: agent -->`, which every worker post ends with since agents post under the owner's login, is headed `Agent text` |
| Review comments and threads | the watcher passes the trusted ones to the worker it starts for a follow-up |
| Any other comment or review | not passed: `instructions/worker.md` tells workers to read none themselves |

Run unattended CedarLoom work only in an isolated environment: a dedicated machine or VM you can restore, or a [dev container](https://code.claude.com/docs/en/devcontainer), with scoped tokens.
