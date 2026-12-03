# Orca commands

Checked with Orca 1.4.254 to 1.4.287.
Checked with Claude Code 2.1.330.

The project bot starts and reaches its fresh workers only through Orca. `ORCA` stands for the executable the session resolved and used for `ORCA skills get orchestration`; substitute it, do not run `ORCA` literally. Load that guide first: it is the version-matched source for every command and state, and it wins where an Orca file differs. Prefer `--json`.

Contents: [Start the run](#start-the-run), [Host limit](#host-limit), [Land items](#land-items).

## Start the run

The start condition of every run, checked before `run-create`; when one of these fails, start nothing and tell the owner which one and why:

1. The session is Claude Code.
2. An Orca executable is found, and `ORCA skills get orchestration` succeeds.
3. `ORCA status --json` prints `result.runtime.appVersion`, the version of the running Orca app, at [1.4.259](https://github.com/stablyai/orca/releases/tag/v1.4.259) or later: three numbers `<major>.<minor>.<patch>`, compared number by number. A missing field means Orca is not running, or too old. `0.0.0-dev` and a value of any other form fail too. `ORCA --version` shows the installed CLI, not the running app: it goes into the message to the owner and never admits a start.

`ORCA orchestration run-create --objective "issue work: <project names>" --json` once, then one start per worker, a batch being one worker.

Every worker starts in a worktree of its own, made first so that its prompt can name its result file ([Worker reports](outcomes.md#worker-reports)); a Claude Code worker then by its project's [mode](modes.md#modes):

```text
ORCA worktree create --name <number>-<slug> --repo path:<project path> --base-branch <default branch> --no-parent --setup run --json
```

Supervised: a terminal the project bot makes, on the host's default Claude Code login, so that its launch carries `--permission-mode auto`. Orca's own launch adds the flag of Orca's agent permission setting, the user's choice in Orca's Settings, Agents, Agent Permissions, which Orca ships at "full-access", and that adds `--dangerously-skip-permissions` for Claude Code; `worker-start` takes no permission flag, and its `--model` and `--effort` do not combine with `--terminal`. So no Claude Code worker starts through Orca's own launch. The `--permission-mode` flag wins over every settings file's `permissions.defaultMode` ([permission modes](https://code.claude.com/docs/en/permission-modes)), so a user's `"defaultMode": "bypassPermissions"` does not reach the worker. Where auto mode is not available to the session (a model without it, an organization or a settings file that turned it off, Anthropic turning it off), Claude Code starts it in Manual instead (same page). Manual prompts for every worker: `permissions.disableAutoMode` set to `"disable"` in a settings file the worker loads ([settings reference](https://code.claude.com/docs/en/settings-reference)), which also applies to the user's own sessions there. Another agent's supervised worker keeps Orca's own launch (Codex: below).

Before the first Claude Code start of a run, `env which claude` prints `<claude path>`, the absolute path of the `claude` executable on the PATH (`env` runs the external `which`, so no shell alias or function answers). Every version check runs `'<claude path>' --version` and every launch line below starts `'<claude path>'`, so the check reads the executable the terminal starts, whatever PATH the terminal's login shell has. Before the first supervised Claude Code start, that check prints 2.1.330 or later, the CedarLoom minimum ([Automatic bounds](modes.md#automatic-bounds)). No output, a path that does not start with `/` or holds a quote, `$`, `\` or a backtick, or a lower version: start no Claude Code worker and name the path and the version in the report.

The launch unsets `CEDARLOOM_ROLE`, so a worker takes the rules of a session without a role, unless a settings file of the worker sets it.

```text
node <skill folder>/worker-settings.mjs --supervised <worktree path> <project path>
node <skill folder>/worker-settings.mjs --check --supervised <worktree path> <project path>
ORCA terminal create --worktree path:<worktree path> --title <number>-<slug> --command "env -u CEDARLOOM_ROLE CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '<claude path>' --autocompact 200k --model '<model>' --effort <effort> --permission-mode auto" --json
ORCA terminal wait --terminal <terminal> --for tui-idle --timeout-ms 60000 --json
ORCA orchestration worker-start --spec-file <filled spec file> --terminal <terminal> --worktree path:<worktree path> --task-title '<chat name>' --keep-open --json
```

The first two lines write and check its rule file ([Worker rules](modes.md#worker-rules)) before each start and retry; a failure starts nothing and makes the item BLOCKED. `worker-start` on a session that is not idle yet fails with `agent_unconfigured`, hence the wait. The same lines serve the start, a retry and a Claude Code worker of an automatic project that falls back to supervised. Its spec takes `kind` `supervised`, whose Rule file line keeps the worker off `.claude/settings.local.json`.

Automatic: a terminal of its own as well, its launch carrying `--permission-mode auto` and the settings below:

```text
ORCA terminal create --worktree path:<worktree path> --title <number>-<slug> --command "env -u CEDARLOOM_ROLE CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '<claude path>' --autocompact 200k --model '<model>' --effort <effort> --permission-mode auto --settings '<run folder>/settings/<id>.json'" --json
ORCA terminal wait --terminal <terminal> --for tui-idle --timeout-ms 60000 --json
ORCA orchestration worker-start --spec-file <filled spec file> --terminal <terminal> --worktree path:<worktree path> --task-title '<chat name>' --keep-open --json
```

A Codex worker then starts with `node <skill folder>/worker-settings.mjs --exclude <worktree path> <project path>`, a line for a Codex start and retry only, which lists its result file in the shared `.git`'s `info/exclude` (a failure starts nothing and makes the item BLOCKED), then `ORCA orchestration worker-start --spec-file <filled spec file> --worktree path:<worktree path> --agent codex --model "<model>" --effort <effort> --task-title '<chat name>' --keep-open --json`.

- `--autocompact 200k` caps the worker's context at 200,000 tokens before it compacts, and `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false` turns off the next-prompt suggestions no one reads in a worker terminal. `env` sets the variable in any login shell, and it runs the binary at `<claude path>`, never a shell alias or function named `claude` (one that adds `--dangerously-skip-permissions`, say): keep `env` first in every form of the line.
- No launch line in the Orca files carries a permission-bypass flag. A Codex worker gets the flag of Orca's agent permission setting (under "full-access", `--dangerously-bypass-approvals-and-sandbox`, which also turns off Codex's sandbox). A Claude Code worker's `terminal create --command` line, supervised or automatic, is the project bot's alone: that setting adds nothing to it.
- Automatic is for a Claude Code worker only (a Codex worker of an automatic project takes the [fallback](#fallback-to-supervised)): write its settings file first ([Automatic bounds](modes.md#automatic-bounds)), `<id>` being `<number>-<slug>`. Before each such worker, pass [Automatic start](automatic-start.md); the probe worker starts the same way in a worktree `probe-<r>` with the probe as its spec, and is released and its worktree removed after it. The `--check` read of check 2 is the last command before every `terminal create` of an automatic worker, a retry included, and the launch's `--settings` takes the same absolute path as that read: a relative one would name a file in the worktree. A failed check or probe step takes the [fallback](#fallback-to-supervised), except a failed `--check` read of an item, or check 3 or 4 failing at a later start, which makes that item BLOCKED and starts no worker.
- Write the filled spec to a file in the run folder and pass that file with `--spec-file`, so issue text is never read by the shell.
- The model and effort are those of the spec's `Agent:` line, the model inside single quotes. Leave out what that line gives as the agent default, and the effort whenever the model is left out. A spec of kind `supervised` ends that line with `permission mode auto.`: the `permission mode the agent's default.` of `spec.mjs`'s base text holds only for kind `default`.
- A Claude Code worker takes its task only once its agent reached its idle prompt. A `terminal wait` that times out or ends in another state starts no worker: read its screen once (`ORCA terminal read --terminal <terminal> --screen --json`). Such a start has a worktree and a terminal but no dispatch, so neither `worker-list` nor [Clean up](orca-clean-up.md) sees them:
  - A dialog there (a trust question, a login) is the owner's ([Rules](SOUL.md#rules)). List the issue, the terminal handle and the worktree path for the owner, and count it as a working worker ([Host limit](#host-limit)) until the owner acts.
  - Anything else is a failed start ([outcomes.md](outcomes.md)). Close the terminal (`ORCA terminal close --terminal <terminal> --json`); the one retry runs in that worktree with a new terminal, from the `worker-settings.mjs` line that writes the settings or rule file (`--supervised` for the rule file), checks 3 and 4 of [Automatic start](automatic-start.md) for an automatic worker and the file's `--check` read on, and makes no second worktree.
- `<chat name>` is the spec's ([spec-template.md](spec-template.md)): `--task-title` names the worker's task in Orca with it, and the spec's Chat name line names its chat. An automatic worker runs no Orca command, so its chat keeps the name Orca gives it.
- `<number>-<slug>` takes the first issue of a batch, for the worktree, the terminal title and `--name`. `worktree create` prints the worktree path.
- When the agent refuses the model, start without `--model` and `--effort` and say so in the report.
- A Claude Code worker's start and retry keep `--keep-open`, without which Orca releases a worker about 2 minutes after its accepted `worker_done` (`autoReleaseAt` in `worker-show` and `worker-list`). Its terminal comes from `terminal create`, and `worker-release` never closes such a pre-existing terminal, so the project bot closes it: an automatic worker's at its report, a supervised one's once its pull request is merged or left for the owner ([Clean up](orca-clean-up.md)).
- Keep the returned dispatch id and task id per worker with its project, issues, worktree path and branch names (the spec's `<type>/<number>-<slug>`); every later command takes the dispatch id. `worker-show`, `worker-read`, `worker-retain` and the stall check take the newest; `worker-release` takes each, newest first, and an older one already released reports `already_released`. `<branch>`, `<default branch>` and `<owner/repo>` in the Orca files are the names of that spec.
- A non-zero exit means no worker: read `failedStage` and `residualResources` before trying again. A retry after a failed Codex `worker-start` runs in that worktree, its `--exclude` line first, and makes no second worktree.


### Fallback to supervised

An automatic project whose [Automatic start](automatic-start.md) failed runs supervised for the rest of the run, and so does a Codex worker of an automatic project. Such a worker starts as a supervised one (above) and has none of the automatic bounds (no settings file): a Claude Code one runs in auto mode with the worktree rule file of [Worker rules](modes.md#worker-rules), as every supervised one does, and a Codex one with Orca's agent permission setting, under the shipped "full-access" with no permission prompt. For a failed start, write in the report the project, the failed check or step, and that its workers run without the automatic bounds, its Claude Code workers in auto mode, or after a failed version check that none starts ([Start the run](#start-the-run)). For a Codex worker, the report names that worker and that it runs without the automatic bounds under Orca's setting.

## Host limit

The limit is machine-wide, and `worker-list` covers one run (the bound one unless `--run` is given). Count the rows whose `outcome` is `in_progress` in every run that `ORCA orchestration run-list` shows, before starting workers: a kept-open worker's terminal state is `retained` also while it works. An automatic or supervised Claude Code worker whose terminal close is confirmed (Release) does not count, whatever its row shows; for a `term_` row of another run, or one this run has no record of, the close is confirmed when `ORCA terminal list --json` no longer lists its terminal. A start held at a dialog ([Start the run](#start-the-run)) counts as working too: a terminal that `ORCA terminal list --json` lists in a worktree of the project that no worker row names is one, until that terminal closes. The pick precheck counts so itself ([orca-count.mts](orca-count.mts)).

The machine sets the limit, never a project's policy. The precheck ([Project bot starts](#project-bot-starts)) admits a start while all of these hold: free memory minus a reserve fits one more worker's memory, estimated from the agent sessions it samples; memory pressure is not critical, and swap grew since the precheck before by at most 4 GiB a minute or 8 GiB plus 4 GiB an hour, whichever allows less; the 1-minute load is below the machine's cores; free disk is above `cleanup.diskFloorGB`; and the accounts' usage that `cswap list --json` reports leaves room for a worker to finish (without cswap, the machine alone decides). An account's weekly room is its pace line (100 minus `usage.weeklyReservePct` over its week) less its use, at least 0: an account over its pace or at the target adds none and takes none from the others. While the active account, where workers run, has reached the target and 90 percent and another has room, starts wait for cswap to switch. Projects share the free slots: a start the precheck refuses leaves a want for its issue in the host lock folder, which a later precheck of that issue renews and which lapses after 35 minutes, and each free slot goes to the project with ready work and the fewest running workers, a tie to the oldest want, so a project alone takes every slot. A start that its own usage holds (its model's window, an account) leaves none. The machine's settings are `<host lock folder>/host.json`, every one optional; an invalid file starts nothing until it is fixed:

| Setting | Meaning | Without it |
|---|---|---|
| `maxWorkers` | the most workers at once, `"auto"` or 1 to 64 | `"auto"`: the performance cores |
| `memory.reservePct` | percent of memory kept free | 10 |
| `usage.enabled` | `false` turns the usage check off | `"auto"`: on when cswap answers |
| `usage.weeklyReservePct` | percent of each account's week kept for sessions that are not workers | 10 |
| `projects.<project>.maxWorkers` | the most workers of one project at once, 1 to 64 | no cap |

Orca reserves no slot and lists a start in `worker-list` once `worker-start` returns, so each start's own precheck ([Project bot starts](#project-bot-starts)), not the count alone, decides whether it goes ahead. A run's starts that pass go out at once; a later start counts again only after every start before it is listed, held at a dialog or failed.

### Project bot starts

Names as in [bot-project.md](bot-project.md). Orca picks a fresh worker's worktree path, and so its result file: make that worktree ([Start the run](#start-the-run)) before the precheck, and keep it for a `recount`'s new count. An exit 1 that ends the start, and any exit 2, removes that worktree, just made and never dispatched, so none without a dispatch is left: `ORCA worktree rm --worktree path:<worktree path> --run-hooks --json`, since no worker ran in it. A worker's worktree goes by [Clean up](orca-clean-up.md). Before a run's starts, note the UTC second `<t>` (`date -u +%Y-%m-%dT%H:%M:%SZ`) and count working workers as above, once, `<running>` those of them whose terminal `ORCA terminal list --json` lists in a worktree of the project (`git -C <clone> worktree list --porcelain` of each of its clones), held starts included; then, for each start in turn, `node <skill folder>/precheck.mjs --host-limit <host lock folder> --working <count> --running <running> --project <project> --issue <owner/repo>#<n> --disk-floor <cleanup.diskFloorGB> --model <model> --counted-at <t> --reserve <bot home>/prompts/<name>.md --result <the start's result file> <folders>`, `<folders>` the `prompts/` folders of the homes `ORCA bot list` names, `<model>` the model of the spec's `Agent:` line (left out with `--model` for the agent's default) or `codex` for a Codex worker. Only exit 0 starts: it made the prompt file, which a failed start deletes. `<owner/repo>#<n>` is the start's first issue. Quote its last line, `host: ...` (the limit, its bound, the share and their numbers), in the run's report. Exit 1 printing `recount`: a worker left the folders for the Orca count after `<t>`, so take a new `<t>` and count once more. Any other exit 1 ends the run's starts, as a later one gets the same share, unless its `host:` line says the start's own usage holds it: then only the run's starts on the same model end. The next pick sweep, never a one-time automation, retries them. Exit 2: the precheck cannot count (an argument, the host lock held past its wait, a prompts folder it cannot read), so the run's starts end too; quote its error line in the run's report.

A fresh worker's prompt file counts that worker until the Orca count shows it. Once it does, or the run ends, delete the file with `node <skill folder>/precheck.mjs --hand-over <its absolute path> --lock <host lock folder>/host-limit.lock`, which records the time under the lock, so a start counted before it counts again.

## Land items

The project bot keeps one Orca item per owner pull request that the owner's yes can land, titled `Land <owner/repo>#<n>` ([Merge](bot-project.md#merge)). The bot runs these commands from its own chat:

```text
ORCA bot item list --link pr:<owner/repo>#<n> --json
ORCA bot item add --title 'Land <owner/repo>#<n>' --link pr:<owner/repo>#<n> --json
ORCA bot item set <item> --status needs-you --comment-file <run folder>/ask-<key>.txt --ask '<ask>' --option '<option 1>' --option '<option 2>' --recommended 1 --json
ORCA bot item comment <item> --text-file <run folder>/<file> --json
```

- `list` finds the item; `add` makes it when there is none. The ask, the options and the comment file come from `text.mts question` (bot-project.md); their only pull request text is the owner-only paths, at most 20, none with a control or format character.
- A new ask replaces an earlier one that has no answer. The owner answers with a quick reply, which Orca stores as the label alone, or in their own words.
- Orca mails the answer to the item's chat, which wakes the project bot. `merge.mjs` and the catch-up sweep read the item with `ORCA bot item show <item> --json`, then `--after <cursor>` for each further page.
- `<orca>` in `merge.mjs --orca` and in the catch-up precheck is the absolute path of `ORCA`. Resolve it once with `command -v orca` and write the path out: the dispatch guard refuses a word the shell fills in, in a command that names Orca.
- No session drives Orca's own window with `orca computer` or names its item store: the dispatch guard refuses both (rules `orca-app` and `item-store`).
