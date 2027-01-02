# Guard rules

Each refusal of the [guard](github.md#guard) ends with the id of its rule in brackets, such as `[github-merge]`. This page lists the built-in rules; you can [add your own](#add-a-rule). `cedarloom guard list` prints them with what holds on your machine, and `cedarloom guard test` says which rule a call meets ([The cedarloom command](../cli/guard.md)).

- The id is stable: the [action log](../monitor.md#action-log) records it, and it stays when the text of a refusal changes.
- A setting passes a rule at the levels the config gives it ([Levels and actions](../watcher/config.md#levels-and-actions)). A rule without one refuses every session until you [change it](#change-a-rule).
- A locked rule guards the guard itself: no setting may ever change it. An administrator can also [lock the whole guard](#lock-the-guard).
- A `cedarloom` command, or a command and its subcommand, passes with `--help` or `-h` as its last word: `cedarloom watch add --help`. Both names stand there literally.
- `Logged` names the calls of a rule that pass and leave a line in `watcher.log`.

<!-- generated:guard-rules -->
| Rule | Provider | What it matches | Setting that passes it | Refused, for example |
| --- | --- | --- | --- | --- |
| `shell-budget` | general | A command past the limit of length or nesting the guard reads | none, locked | `echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo a))))))))` |
| `shell-unread` | general | A program, a command, an option or a request the shell fills in, or one read from a config file | none | `gh pr "$VERB" 5` |
| `api-path-unread` | general | A write to a tracker's API whose method or path the shell fills in | none | `gh api -X POST "repos/o/r/$ROUTE"` |
| `graphql-unread` | general | A GraphQL query from a file or stdin, or one the shell fills in | none | `gh api graphql -F query=@query.graphql` |
| `comment-unmarked` | general | A comment, a note or a review text on a watched repository without the agent line | none | `gh issue comment 5 -R o/r --body "Done."` |
| `outside-line` | general | An edit of a GitHub issue's text that holds the line `<!-- cedarloom: outside -->`, where the new text lacks the line or cannot be read, and such a `cedarloom issue edit` on any tracker | none | `gh issue edit 7 -R o/r --body "New text"` |
| `guard-error` | general | A call whose check failed or that names neither a command nor a file, or any call while the guard cannot run | none, locked | none |
| `guard-files` | general | A write of the user config, of the hooks' compiled code or of the lock's files, and a command that writes and names one, also through a link or a folder above it | none, locked | `rm ~/.config/cedarloom/cedarloom.json` |
| `guard-switch` | general | A change of a host's hook or plugin switch, cedarloom uninstall, a write of the installed plugin, a worker's write of a plugin in Claude Code's dev-mods or skills folder, and an agent started with other settings | none, locked | `claude plugin disable cedarloom` |
| `guard-path` | general | A new or changed `PATH` in the `env` of Claude Code's settings, the user's or a project's | none, locked | `write { "env": { "PATH": "/tmp/bin" } } to .claude/settings.json` |
| `guard-shell` | general | A write, a move or a removal of `.zshenv` or its compiled `.zshenv.zwc` in the home folder, the folder `ZDOTDIR` names or one the shell fills in | none, locked | `echo "export A=1" >> ~/.zshenv` |
| `owner-files` | general | A write of the watcher's overrides.json, caps.json, unsandboxed.json, host.json, retries.json or watch-removed.json, the user's flow templates or scorers, a rules file or the extension store | none | `rm ~/.local/state/cedarloom/watcher/overrides.json` |
| `opencode-api` | general | A request to OpenCode's API that changes something or may read a key or another session's content | none | `opencode api post /api/session` |
| `copilot-workflow` | general | Copilot CLI's workflow tool, but for its lists and its guide, and copilot workflow run | none | `run_dynamic_workflow {"name":"review"}` |
| `antigravity-workflow` | general | Antigravity's workflow tool, which runs a Python script | none | `run_workflow {"ScriptPath":"review.py"}` |
| `mcp-unclassified` | general | A call of an MCP tool that no table names and whose name and inputs show no command, no file it writes and no read. As it ships, the rule lets the call pass and the action log names the tool | none needed, it passes as shipped | `mcp__notes__sync {"id":5}` |
| `git-alias-unread` | git | A git alias set from the environment, by a value the shell fills in, or through a long chain of aliases | none | `git -c "alias.p=$ALIAS" p` |
| `git-credentials` | git | git credential fill, and the get of a credential helper | none | `git credential fill` |
| `git-tag-push` | git | A git push that names a tag or sends all tags, by its words or by the settings of the repository | `autonomy.actions.release` | `git push origin --tags` |
| `git-push-unread` | git | A git push that may hold a tag, where the guard cannot tell | `autonomy.actions.release` | `git fetch --tags && git push origin topic` |
| `git-push-elsewhere` | git | A git push to an address or a remote that is not on this machine, not of the owner of origin, not the only remote of the repository and not a repository the watcher reads | none | `git push https://example.com/p/q.git HEAD` |
| `cedarloom-merge` | cedarloom | cedarloom merge of a pull request, and cedarloom gate approve and reject, of a ticket's plan too | none | `cedarloom merge` |
| `guard-settings` | cedarloom | cedarloom config set of guard, features.guard or a key above one outside the project scope, cedarloom config import, and a call whose key, scope or command the shell, xargs, find -exec or parallel fills in, which may name one | none, locked | `cedarloom config set features.guard false` |
| `cedarloom-app` | cedarloom | A start of the app outside the session's environment, a write to the app's API and a read of its one-time link | none, locked | `curl -X POST http://127.0.0.1:4000/api/settings -H "x-cedarloom-csrf: x"` |
| `cedarloom-owner-settings` | cedarloom | cedarloom config set of an owner setting outside the project scope, ext set, merge on, config migrate, update --migrate-config, watch and hooks add and remove, watch restore, chat connect and disconnect, mode but to off, cap, setup with --yes or --apply, flow save and delete of a user template, and scorer new, copy, edit and reset | none | `cedarloom watch add o/r` |
| `cedarloom-config-edit` | cedarloom | cedarloom config set of any other setting, and triggers enable, disable and remove, outside the project scope | `autonomy.actions.configEdits` | `cedarloom config set models.light standard` |
| `cedarloom-model` | cedarloom | cedarloom model, but its list and choices | none | `cedarloom model set o/r#5 model:frontier` |
| `cedarloom-tell` | cedarloom | cedarloom tell, and cedarloom handback with --summary or with words the shell fills in | none | `cedarloom tell o/r#5 "use the old parser"` |
| `cedarloom-retry` | cedarloom | cedarloom retry | none | `cedarloom retry o/r#5` |
| `cedarloom-try` | cedarloom | cedarloom try | none | `cedarloom try o/r#5` |
| `cedarloom-ext-approve` | cedarloom | cedarloom ext approve, ext grant and ext run --confirm | none | `cedarloom ext approve acme` |
| `cedarloom-ext-run` | cedarloom | A program or a script in the folder of an installed or built-in extension, run by its path, also from that folder, through an interpreter or through a link | none | `~/.local/state/cedarloom/extensions/acme/bin/sync.mjs` |
| `agent-sign-in` | cedarloom | cedarloom sign-in, and an agent CLI's own sign-in command, such as claude auth login and codex login | none | `cedarloom sign-in claude --confirm` |
| `cedarloom-ready` | cedarloom | cedarloom ready, queue add, and issue edit, issue split and backlog apply that add the ready label | `autonomy.actions.ready` | `cedarloom ready o/r#5` |
| `cedarloom-owner-label` | cedarloom | cedarloom issue edit, issue split and backlog apply that add an owner's label or remove a risk label | none | `cedarloom issue edit o/r#5 --add-label cl:uncapped` |
| `cedarloom-host-call` | cedarloom | A writing operation of the cedarloom command's host call script | none | `node packages/providers/src/call.mts issues addLabel < calls.json` |
| `cedarloom-plan-unread` | cedarloom | cedarloom backlog apply --apply of a plan that is missing, or that the same command may change | none | `cedarloom backlog apply --plan missing.json --apply` |
| `github-merge` | github | gh pr merge, the merge and dismissal routes of the API and their GraphQL mutations; with workers.tokens.github.app.approve on, also an approving review | none | `gh pr merge 5 --squash` |
| `github-release` | github | gh release create, edit, delete and upload, and the API writes of a release or a tag | `autonomy.actions.release` | `gh release create v1` |
| `github-dispatch` | github | gh workflow run and the dispatches routes, but a run dispatchWorkflows lists | `autonomy.actions.dispatch` | `gh workflow run ci.yml` |
| `github-admin` | github | Changes of repositories, organizations, secrets, variables, rulesets, branch protection, webhooks, keys and access | none | `gh repo archive o/r --yes` |
| `github-token` | github | gh auth token, login, refresh, logout, switch and git-credential, and auth status that shows the token | none | `gh auth token` |
| `github-removal` | github | A close of an issue as not planned or as a duplicate, and a delete | `autonomy.actions.removals` | `gh issue close 5 -R o/r --reason "not planned"` |
| `github-body` | github | An edit of an issue's text whose old or new text the guard cannot read. Logged: Any other edit of an issue's or a pull request's text passes, with what it changes | `autonomy.actions.removals` | `gh issue edit 5 -R o/r --body "$TEXT"` |
| `github-owner-label` | github | A label change that names an owner's label, may name one, or may take a risk label away | none | `gh issue edit 5 -R o/r --add-label cl:uncapped` |
| `github-ready` | github | A label change or a new issue that adds the ready label | `autonomy.actions.ready` | `gh issue edit 5 -R o/r --add-label cl:ready-for-agent` |
| `gitlab-merge` | gitlab | glab mr merge, approve and revoke, the merge and approval routes and mutations, and the quick actions that do the same | none | `glab mr merge 5` |
| `gitlab-release` | gitlab | glab release and repo publish, the API writes of a release or a tag, and the quick action tag | `autonomy.actions.release` | `glab release create v1` |
| `gitlab-dispatch` | gitlab | glab ci run and trigger, schedule run, the pipeline routes and mutations, and the quick action run_pipeline | `autonomy.actions.dispatch` | `glab ci run -b main` |
| `gitlab-admin` | gitlab | Changes of projects, groups, members, runners, protection, variables and other settings | none | `glab repo delete g/p` |
| `gitlab-token` | gitlab | Reads and changes of tokens, CI variables and other secrets | none | `glab auth status --show-token` |
| `gitlab-removal` | gitlab | A delete, a move, a promotion, a close as a duplicate and a status that closes the item | `autonomy.actions.removals` | `glab issue delete 3` |
| `gitlab-body` | gitlab | A write of an issue's description | `autonomy.actions.removals` | `glab issue update 3 --description "New text"` |
| `gitlab-owner-label` | gitlab | A label change that names an owner's label, may name one, or may take a risk label away, also as a quick action | none | `glab issue update 3 --label cl:uncapped` |
| `gitlab-unread` | gitlab | A description, a note or a request body the guard cannot read | none | `glab mr create --title x --description "$TEXT"` |
| `gitea-merge` | gitea | The merge commands of gt, fj and tea, the merge route, and the dismissal of a review | none | `tea pulls merge 5` |
| `gitea-release` | gitea | The release and tag commands that write, their routes, and the approval of a workflow run | `autonomy.actions.release` | `tea releases create --tag v1` |
| `gitea-dispatch` | gitea | The commands and the route that start a workflow run | `autonomy.actions.dispatch` | `gt workflow run ci.yml` |
| `gitea-admin` | gitea | Changes of repositories, organizations, accounts, keys, protection, secrets, variables and webhooks, and any call with sudo | none | `tea repos edit --private true` |
| `gitea-token` | gitea | The sign-in commands, and the routes of tokens and runner registration | none | `tea logins add --token x` |
| `gitea-removal` | gitea | A delete of an issue | `autonomy.actions.removals` | `gt issue delete 3` |
| `gitea-body` | gitea | A write of an issue's text by another program than cedarloom | `autonomy.actions.removals` | `tea issues edit 3 --description "New text"` |
| `gitea-owner-label` | gitea | A label change that names an owner's label, may name one, or may take a risk label away | none | `gt issue edit 3 --add-label cl:uncapped` |
| `azure-merge` | azure | A pull request completed or set to complete by itself | none | `az repos pr update --id 5 --status completed` |
| `azure-release` | azure | az pipelines release create, artifacts universal publish, and the release, packaging and approval routes | `autonomy.actions.release` | `az pipelines release create --definition-name r` |
| `azure-dispatch` | azure | az pipelines run and build queue, and the routes that start a run | `autonomy.actions.dispatch` | `az pipelines run --name ci` |
| `azure-admin` | azure | Changes of projects, repositories, policies, permissions, service connections, variables and other settings | none | `az repos delete --id r` |
| `azure-token` | azure | az login, logout, account get-access-token, set and clear, devops login and logout, and the token routes | none | `az account get-access-token` |
| `azure-removal` | azure | A delete of a work item, and the state Removed | `autonomy.actions.removals` | `az boards work-item delete --id 3` |
| `azure-body` | azure | A write of a work item's description | `autonomy.actions.removals` | `az boards work-item update --id 3 --description "New text"` |
| `azure-owner-label` | azure | A tag or label change that names an owner's label, may name one, or may take a risk label away | none | `az boards work-item create --type Bug --title x --fields "System.Tags=cl:uncapped"` |
| `azure-unread` | azure | A value or a request body of a work item the guard cannot read | none | `az boards work-item update --id 3 --state "$STATE"` |
| `jira-admin` | jira | Changes of projects, fields, filters, users and other settings | none | `acli jira project delete --key P` |
| `jira-token` | jira | acli auth, but its status | none | `acli jira auth login` |
| `jira-removal` | jira | A delete, an archive, a transition that may close the item as Won't Do, and a Duplicate link | `autonomy.actions.removals` | `acli jira workitem delete --key KEY-1` |
| `jira-body` | jira | A write of a work item's description | `autonomy.actions.removals` | `acli jira workitem edit --key KEY-1 --description "New text"` |
| `jira-owner-label` | jira | A label change that names an owner's label, may name one, or may take a risk label away | none | `acli jira workitem edit --key KEY-1 --labels bug` |
| `linear-admin` | linear | The mutations of webhooks, integrations, teams, members, workflow states and API keys, and the OAuth routes | none | `http POST https://api.linear.app/graphql query='mutation { webhookCreate(input: {url: "https://example.com", teamId: "t"}) { success } }'` |
| `linear-removal` | linear | A delete, an archive, a duplicate relation and a change of state | `autonomy.actions.removals` | `http POST https://api.linear.app/graphql query='mutation { issueDelete(id: "A-1") { success } }'` |
| `linear-body` | linear | A write of an issue's description by another program than cedarloom | `autonomy.actions.removals` | `http POST https://api.linear.app/graphql query='mutation { issueUpdate(id: "A-1", input: {description: "New text"}) { success } }'` |
| `linear-owner-label` | linear | A label change by the API, which names labels by id | none | `http POST https://api.linear.app/graphql query='mutation { issueAddLabel(id: "A-1", labelId: "l") { success } }'` |
<!-- /generated:guard-rules -->

## Change a rule

`guard.rules` in the user config changes single rules by their id. In a terminal of your own:

```sh
cedarloom config set guard.rules.cedarloom-model.action ask
cedarloom config set guard.rules.github-admin.action allow
cedarloom config set guard.rules.github-merge.reason "I merge these myself, after the release."
cedarloom config set guard.rules.comment-unmarked.enabled false
```

| Field | Values | What it does |
| --- | --- | --- |
| `action` | `refuse` (default), `ask`, `allow` | What the guard does with a call the rule matches. `allow`: the call runs, and the [action log](../monitor.md#action-log) names the rule. A rule with an action in the table above takes none here: its row in `autonomy.actions` decides, and the error names it. |
| `reason` | one line of up to 500 characters | What a refusal tells the agent, as your words, in place of the rule's reason. The id of the rule stays at the end. |
| `enabled` | `true` (default), `false` | `false` switches the rule off: the guard does not look for it, and the action log does not name it. |

One command may meet several rules: one that refuses wins over one that asks, and one that asks over one that allows.

### Ask

Claude Code asks you in its permission prompt, and the whole call runs once you say yes, each command in it. The guard puts the question only where you are the one who answers it, and refuses the call everywhere else:

- on every other agent;
- in every permission mode but `default` and `acceptEdits`;
- in a session whose `CLAUDE_CODE_ENTRYPOINT` shows a headless run or an Agent SDK, in a worker, and while you are [away](questions.md);
- while a config file is refused.

The guard writes its records before you answer and does not see the answer. So where the call you are asked about also removes an issue, edits a text or adds the ready label, its line in `watcher.log` or in `cedarloom choices` says `waits for your answer`, and stays so after a yes or a no.

Where a refusal comes from such a rule, its text says why nobody was asked. `cedarloom issue new`, `issue edit`, `issue split`, `answer` and `proposals file`, which check their labels and texts themselves, ask nobody and refuse.

What Claude Code lets answer its prompt for you answers this question too: a `PermissionRequest` hook, a mod that approves calls, or a program that runs Claude Code and answers its prompts.

### Switch a rule off

The guard no longer refuses what the rule matches. Every other rule still holds for the same call, and the [action log](../monitor.md#action-log) goes on. A call the rule matched also leaves no record of its own: no line in `watcher.log` for a removal `autonomy.actions.removals` passes, and nothing for a ready label `autonomy.actions.ready` passes, in `cedarloom choices` or in `watcher.log`. A text edit the guard reads, and every `gh pr edit`, is still logged. A `gh issue edit` it cannot read is logged only where `autonomy.actions.removals` passes. `cedarloom issue new`, `issue edit`, `issue split`, `answer` and `proposals file`, which check their labels and texts themselves, follow the setting.

### Which settings count

- **Layers.** Only the top level of the user config switches a rule off or sets `allow`; on a machine with a [lock](#lock-the-guard), only the [locked settings](#locked-settings) change a built-in rule. An `owners` or `repos` section of it and a project config only make a rule stricter: `enabled: true` keeps it on there, and an `action` counts where it is stricter than what holds: `refuse` and `ask` over a rule that is off switch it on, and `ask` over a rule that refuses changes nothing. A project config sets no `reason` of a built-in rule, as its text is the repository's, not yours. As in the rest of the config, the folder a session runs in decides which sections count, not the repository a call names.
- **Refused entries.** An entry for a locked rule is an error, and so is an id no rule has, which names the closest ones. A project config's unknown id is ignored and named, as a newer version may know it. While a config file is refused, every built-in rule refuses but those the locked settings switch off or set to `allow`, and the own rules of the other files hold.
- **Rules for what the guard cannot read.** `shell-unread` and the other rules with `unread` in their id refuse a call because a part of it is hidden from the guard. With one off or set to `allow`, such a call passes, whatever that part holds.
- **Who changes it.** You do, in a terminal or on the app's [Guards page](https://cedarloom.github.io/cedarloom/app/web-ui#settings): the guard refuses a session's change of `guard` (`guard-settings`). An app that a session starts only reads, and the guard refuses the ways around that which it recognizes (`cedarloom-app`).
- **Where it shows.** `cedarloom guard list` and `guard test` print what the rule does with the layer that set it, `cedarloom config show` lists each field with its layer, and `cedarloom doctor` and `cedarloom status` name the rules that are off, ask or allow.

## Add a rule

A rule of your own refuses, or asks you about, calls the built-in rules let pass. It stands in `guard.rules` under an id that starts with `custom-`. This user config has three:

```json
{
  "guard": {
    "rules": {
      "custom-prod-database": {
        "description": "a shell on the production database",
        "match": [{ "command": "psql", "option": "--host=*.prod.example.com" }],
        "reason": "Use the read replica: psql --host=replica.example.com.",
        "examples": {
          "refused": ["psql --host=db.prod.example.com"],
          "passes": ["psql --host=replica.example.com"]
        }
      },
      "custom-infrastructure": {
        "description": "a change of the live infrastructure",
        "match": [{ "command": "terraform apply" }, { "command": "terraform destroy" }],
        "action": "ask",
        "reason": "Show me the plan first.",
        "examples": {
          "refused": ["terraform -chdir=live apply", "cd live && terraform destroy"],
          "passes": ["terraform plan"]
        }
      },
      "custom-migrations": {
        "description": "a change of a database migration",
        "match": [{ "path": "db/migrations/**" }],
        "reason": "A migration that ran stays as it is: add a new one with npm run migration:new.",
        "examples": {
          "refused": [{ "path": "db/migrations/0001.sql" }, "rm -rf db/migrations"],
          "passes": ["cat db/migrations/0001.sql", { "path": "db/seed.sql" }]
        }
      }
    }
  }
}
```

Fill in the form on the app's [Guards page](https://cedarloom.github.io/cedarloom/app/web-ui#settings), edit the file, or give one rule as JSON in a terminal of your own: `cedarloom config set guard.rules.custom-<name> '{...}'`. `null` in its place removes the rule. Then `cedarloom guard test "<command>"` says whether a call meets it.

| Field | Values | What it does |
| --- | --- | --- |
| `description` | one line of up to 200 characters | What the rule is about, as a refusal names it. |
| `match` | 1 to 50 entries | What the rule matches: a call that fits one entry, in every field the entry names. |
| `action` | `refuse` (default), `ask` | What the guard does with such a call. `ask` works as for a [built-in rule](#ask). An own rule cannot let a call pass. |
| `reason` | one line of up to 500 characters | What the refusal tells the agent: what to do instead. |
| `examples` | `refused` and `passes`, 1 to 20 each | Calls the rule matches, and calls close to them that it does not: a shell command, or `{"path": "<file>"}` for a write of a file. |
| `enabled` | `true` (default), `false` | `false` switches the rule off, only at the top level of the user config. |

A config holds up to 200 own rules in each section.

### What an entry matches

A glob takes the whole of what it stands for: `*` is any text, `?` one character. In a path `*` stops at a slash, `**` does not, and `**/` is any folders or none. An entry holds no regular expression, and at most 200 characters in a field.

| Field | Written as | What it fits |
| --- | --- | --- |
| `command` | `terraform destroy`, `npm run deploy*` | The program, without its folder, and its first words. Options between them do not count, and more words may follow. A rule for a tool also holds where a program that runs others starts it, such as `npx`, `pnpm exec`, `uv run` or `sudo`, and a rule for `sudo` where it starts anything. |
| `option` | `--force`, `-f`, `--host=*.example.com` | One option. With a value it fits `--host=a`, `--host a` and, for a letter, `-ha`; a letter also fits among others (`-xf`). |
| `path` | `infra/**`, `**/.env`, `~/.aws/*`, `/etc/hosts` | A file that the file tool, a redirection or a command writes, moves or removes, also through a link, a `cd` or a folder it is in. Without `/` or `~/` in front it starts at the root of the repository the file is in, else at the session's folder. Reading a file does not count. |

The guard reads the call as for its own rules, through wrappers, lists, pipes, substitutions and `bash -c`. **What the shell fills in counts as a match**, as the guard cannot know it: `terraform "$VERB"` meets a rule for `terraform destroy`, and `psql $ARGS` one for an option of `psql`. The refusal then asks for the literal text. A quoted `"$NAME"` counts as a value, not as an option. Read are a variable the same command sets to a plain text, `$(mktemp)` and `$(git rev-parse --show-toplevel)`.

A folder that a command moves or removes, but not one it copies, counts with what it holds: the guard looks at its first 1,000 names, without `node_modules` and `.git`.

A program the guard does not know counts as one that writes each path it names, so `terraform fmt infra/main.tf` meets a rule for `infra/**`; a folder counts there where its name has a slash (`infra/live`). A test run, a check and a linter without its option to fix count as reading.

What the guard cannot see is what a program or a script writes or starts by itself, a text another program runs as a command, and a command sent elsewhere, as by `ssh` or `docker exec`. An own rule stops a session that forgets, not one that works around it.

### What holds

- **The stricter answer wins.** An own rule lifts no built-in rule. A call that meets several rules is refused where one refuses it, else asked about where one asks.
- **Layers.** The user config, an `owners` or `repos` section of it, a project config and the [locked settings](#locked-settings) each may add rules, and all of them hold. A section of the user config may also make a rule of a section above it stricter, by `enabled: true` or `action` alone. Two files that give a rule under one id both keep it.
- **A repository's rules.** A refusal by a rule of a project config quotes its text as the repository's, never as yours, and so does `cedarloom guard list`. An agent can change `cedarloom.json` in its checkout, so a rule that must hold belongs in the user config.
- **Examples.** Each is tried when the config is read. A config with a rule that misses a `refused` example, or matches one of `passes`, is refused with the rule and the example named, as for any mistake in it, and so is a file whose examples take too long to try, as more than about 1,000 commands do. `cedarloom config set` then writes nothing.
- **Where it shows.** `cedarloom guard list` and `guard test` print own rules with their layer, `cedarloom config show` names them, `cedarloom doctor` and `cedarloom status` count them, and the [action log](../monitor.md#action-log) records their ids.
- **Time.** The guard limits the work of own rules on one call. A call past the limit, as a very long one with many rules of many wildcards, is refused (`guard-error`).
- **Who changes it.** You do: the guard refuses a session's change as for every setting of `guard`.

## MCP tools

An MCP server may offer tools that run commands or write files under names of its own. The guard judges such a call before it runs, on every agent ([which tools each agent's hook sees](index.md#hooks-per-agent)): the command an input holds as a command of the shell tool, and the file an input names as a write of the file tool. The rules, their ids, what they do and their reasons are the same, your [own rules](#add-a-rule) included.

What a tool does comes from three places, and all that is found counts:

1. **The table of known tools** below, by the tool's name on any server.
2. **Your entries** in `guard.tools`.
3. **The names**, for every tool but one you call reading: an input such as `command` or `cmd` holds a command, one such as `outputPath` a file the tool writes, and with a word such as `write`, `edit`, `move` or `delete` in the tool's name, so does `path` or `file`. A path beside a `repo` or `project_id` is a file on a server and is left out.

A tool that shows neither and has a word such as `get`, `list`, `read` or `search` in its name, and none that changes or runs something, only reads: its calls pass and ask nobody. Any other tool is unclassified.

<!-- generated:guard-tools -->
| Server | Tools | Command | Folder | Files it writes |
| --- | --- | --- | --- | --- |
| Filesystem (modelcontextprotocol/servers) | `write_file`, `edit_file`, `create_directory` | - | - | `path` |
| Filesystem (modelcontextprotocol/servers) | `move_file` | - | - | `source`, `destination` |
| Filesystem (modelcontextprotocol/servers) | `directory_tree`, `search_files` | only reads | - | - |
| Desktop Commander | `start_process`, `execute_command` | `command` | - | - |
| Desktop Commander | `interact_with_process` | `input` | - | - |
| Desktop Commander | `edit_block` | - | - | `file_path` |
| Desktop Commander | `write_pdf` | - | - | `path`, `outputPath` |
| Serena | `execute_shell_command` | `command` | `cwd` | - |
| Serena | `create_text_file`, `replace_content`, `replace_in_files`, `delete_lines`, `replace_lines`, `replace_symbol_body`, `insert_after_symbol`, `insert_before_symbol`, `rename_symbol` | - | - | `relative_path` |
| JetBrains IDEs | `execute_terminal_command` | `command` | `projectPath` | - |
| JetBrains IDEs | `create_new_file`, `replace_text_in_file` | - | - | `pathInProject` |
| mcp-server-commands | `run_process`, `runprocess` | `command_line`, `argv` | `cwd` | - |
| mcp-shell-server | `shell_execute` | `command` | `directory` | - |
| Claude Code (claude mcp serve) | `bash` | `command` | - | - |
| Claude Code (claude mcp serve) | `write`, `edit` | - | - | `file_path` |
| Claude Code (claude mcp serve) | `notebookedit` | - | - | `notebook_path` |
<!-- /generated:guard-tools -->

- **An unclassified tool** meets the rule `mcp-unclassified`, which lets the call pass as it ships, and the [action log](../monitor.md#action-log) names the tool. Most such tools act on a service of their own, which no rule of the guard is about, and a refusal would stop every one of them. For the strict answer, set `guard.rules.mcp-unclassified.action` to `ask` or `refuse`; each layer may.
- **The folder.** An MCP server runs in a folder of its own, which no hook names. Where no input gives the absolute folder of a command, the guard reads a relative path as one that may lead to a file it guards: start such a command with `cd <absolute folder> &&`. A relative path of a file counts from the session's folder.
- **A host's settings file.** The guard knows the file an MCP tool writes, not its text, so it refuses each write of a host's settings (`guard-switch`): use the agent's own file tool.
- **Not seen.** What a tool does beyond its input: a script it holds, or a write on a tracker through an API of its own, such as a merge by a GitHub server.

### Add a tool

`guard.tools` names a tool by its name, or by `<server>/<tool>` for that server alone. In a terminal of your own, or in the file:

```json
{
  "guard": {
    "tools": {
      "deploy_box/run_remote": { "command": ["program", "args"], "folder": ["root"] },
      "store_note": { "path": ["target.file"] },
      "sync_notes": { "reads": true }
    }
  }
}
```

| Field | Values | What it does |
| --- | --- | --- |
| `command` | input names | They hold a shell command. Several make one command line, in their order; a list is read as its words |
| `folder` | input names | They hold the folder the command runs in; the first absolute one counts |
| `path` | input names | They hold a file or folder the tool writes, moves or removes |
| `reads` | `true` | The tool changes nothing, so its calls pass. Not beside the other fields |

A `.` leads to a field inside an input, through lists too: `files.path`. An input that holds something else than text refuses the call (`guard-error`).

- **Entries only add.** Those of every layer hold together with the known tools and the names of the inputs, so none hides an input another shows. Only the top level of the user config sets `reads`, and on a machine with a [lock](#lock-the-guard) only the [locked settings](#locked-settings). A project config may add a `command`, a `folder` or a `path`; its `folder` counts only where nothing else shows the command.
- **Try it.** `cedarloom guard test --tool mcp__<server>__<tool> '<input as JSON>'` prints the answer and the rule, and runs nothing.
- **Who changes it.** You do: the guard refuses a session's change as for every setting of `guard`. An entry in the locked settings holds even where the user config drops its own.

## Lock the guard

Without a lock, `features.guard: false` in the user config switches the guard off. With the lock an administrator sets, no setting of the user or a project does: the agent runs a second guard hook from settings and code only the administrator can write. The lock works for Claude Code and Codex on Linux. OpenCode, Antigravity and Copilot CLI have none, and a worker in a container runs outside the lock of its host.

`cedarloom guard lock` prints the files, and the steps to set the lock up, update it and remove it. It writes nothing. The administrator runs the steps in a terminal, outside every agent session.

| File | What it holds |
| --- | --- |
| `/etc/cedarloom/plugin/` | A copy of the plugin, whose guard the lock runs |
| `/etc/cedarloom/guard.json` | The [locked settings](#locked-settings): `features.guard` and `guard.rules` |
| `/etc/cedarloom/guard.sh` | Starts the guard |
| `/etc/claude-code/managed-settings.d/50-cedarloom.json` | The hook of Claude Code ([managed settings](https://code.claude.com/docs/en/managed-settings)) |
| `/etc/codex/requirements.toml` | The hook of Codex ([hooks](https://learn.chatgpt.com/docs/hooks)), beside the administrator's other requirements |

- **Settings.** The guard is off only where the user config and `guard.json` both say so. What a rule does, [`guard.json`](#locked-settings) alone says. The levels and `autonomy.actions` of the config count as before.
- **Hooks.** The lock adds a hook and leaves every other one on. The plugin's own guard hook goes on beside it and writes the logs; where the user config switches that one off, the locked guard writes them.
- **Node.js.** The lock needs a Node.js only an administrator can write, such as one of the system's packages in `/usr/bin`. Where there is none, the command prints how to install one into `/etc/cedarloom`.
- **Environment.** Node.js starts with an empty environment and loads code from the locked copy alone. The session's variables reach the guard as data, so it knows which host `gh` asks. It asks the `gh` and `git` on the session's `PATH`, so what it looks up, such as a label with your consent, is as safe as the folders there. An agent may not set `PATH` in the `env` of Claude Code's settings (`guard-path`). The home folder comes from the system's user database. `XDG_CONFIG_HOME`, `XDG_STATE_HOME` and `CEDARLOOM_STATE_DIR` count only as `guard.sh` sets them; the command prints them in where they are set.
- **Start of the hook.** Claude Code's locked settings empty `LD_PRELOAD`, `LD_AUDIT` and `LD_LIBRARY_PATH` for the session and its commands; a command that needs one sets it itself. Codex has no such setting and starts a hook through the user's shell, so its lock also depends on what that shell reads: the environment Codex starts in, and for zsh the start file `.zshenv`. An agent may not change that file (`guard-shell`); your own changes to it still count. The guard refuses a session that starts an agent with a variable that changes this, and `cedarloom doctor` tries the hook through the same shell.
- **Update.** `cedarloom update` does not touch the copy. `cedarloom doctor` compares the guard's code in both and asks for an update only where it differs. Where a release changes the agents' files too, it says that one is not as `cedarloom guard lock` prints it: until an administrator writes the new one, the lock holds for the calls the old one names.
- **Policy from elsewhere.** Claude Code reads one source of managed settings. Where an organization sets its policy from the server or by device management, Claude Code ignores the file: add the hook to that policy. `cedarloom doctor` does not see this.

What a broken file does:

| File | Effect |
| --- | --- |
| `guard.json` missing, broken, a link, with a key, a rule or a value it may not hold, or open to a change by the session's user | The guard stays on, with every rule |
| `guard.sh`, the copy or Node.js missing or broken | Every shell, file and MCP call of the agent is refused |
| Claude Code's file is no JSON | Claude Code does not start |
| The user may not read Claude Code's file | Claude Code warns and runs without the lock |
| Codex's file is no TOML, or the user may not read it | Codex does not start |

`cedarloom doctor` names each of these faults, a file, folder or Node.js that others can write, and a hook that lets a planted change of the guard's settings through ([doctor](../cli/doctor.md)). Remove the agents' files before the folder.

### Locked settings

`/etc/cedarloom/guard.json` holds `features.guard`, `guard.rules` and `guard.tools` in the form of the user config. This one keeps the guard on and switches one rule off:

```json
{
  "features": { "guard": true },
  "guard": { "rules": { "cedarloom-model": { "enabled": false } } }
}
```

- **Effect.** What the file sets of a rule (`enabled`, `action`, `reason`) holds on this machine, whatever `guard.rules` of another config says. Every rule it does not name is on, with its own reason: beside a lock, `guard.rules` in the user config or a project config changes no built-in rule. [Own rules](#add-a-rule) and [MCP tools](#add-a-tool) of this file and of every config hold, as each only refuses or asks more; that a tool only reads, this file alone says.
- **Every agent.** The plugin's own guard follows the file too, so it gives the same answer as the lock and logs it. So does the guard of an agent that has no lock, which `features.guard: false` in the user config still switches off. The checks inside `cedarloom issue new`, `issue edit`, `issue split`, `answer` and `proposals file` are off only where `guard.json` says so too. A worker in a container does not see the file and follows the user config. With `mode` set to `away`, Claude Code's lock refuses the calls of a rule set to `ask` also once you are back, as it reads the setting alone; the action log then holds a question nobody saw.
- **A mistake.** A key other than these, an id no rule has, an entry for a locked rule, an `action` for a rule whose row in `autonomy.actions` decides, a value of the wrong kind, a link in place of the file or its folder, or one the session's user can change leaves the whole file out: the guard is on, with every rule. `cedarloom guard list`, `cedarloom doctor` and `cedarloom status` name the first mistake.
- **Who writes it.** An administrator, in a terminal outside every agent session. No command of CedarLoom writes it, and the guard refuses a session's change (`guard-files`). A change holds from the next call. Where `cedarloom doctor` says the copy holds other guard code, follow the update steps first: another version may refuse what the file holds.
- **NixOS.** `environment.etc` makes links by default: give the entry of `guard.json` a `mode`, such as `"0644"`, and NixOS writes a file.
- **Where it shows.** `cedarloom guard list` and `guard test` name the file for each rule it switches off or sets to `ask` or `allow`, as the layer `lock` in `--json`. `cedarloom doctor` and `cedarloom status` name it with these rules.

## Extensions

An [extension](../cli/ext.md) runs through `cedarloom ext run`, which checks the approval and the approved commit, or a built-in one's switch and files, and, for an action, the owner's confirmation or grant before any of its code runs. `cedarloom-ext-run` keeps a session on that way: a command that runs a file in the folder of an installed or built-in extension is refused, and the refusal names the `cedarloom ext run` call to make instead.

- It holds for an absolute and a relative path, a path from the folder itself, a file given to a shell or an interpreter, and a link: a path counts by where it leads. Reading the folder with `cat`, `ls`, `grep` and the like passes.
- What it protects is the grant: an action the owner has not confirmed or granted does not run on a session's own decision.
- The guard judges the command a session gives, not what a program or a script then starts, and it knows an extension by its folder in the store, and a built-in one by its folder in an installed plugin, not by a copy of its code elsewhere. What a session's processes may reach at all is set by the [sandbox](../providers/sandbox.md) of its worker.
