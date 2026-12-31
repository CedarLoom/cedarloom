---
name: triggers
description: "Creates, changes, switches, tests and removes a flow trigger, which starts a flow run on an issue, pull request, release, CI or push event or at a time. Use when the user asks for a trigger or for a flow to start on its own."
disable-model-invocation: true
argument-hint: "[what should start which flow, and when]"
metadata:
  writes: "After you approve it: one flow.triggers entry through cedarloom config set, in the scope you pick (user by default, local, or project, which only narrows); the switch or the entry you name through cedarloom triggers enable, disable or remove, which keeps the replaced file as a backup; outside the project scope only where `autonomy.actions.configEdits` passes it, else the command for you to run; a run only when you ask for one now."
---

# Triggers

Arguments: $ARGUMENTS, what the user wants started; without them, ask. Run every command from the repository's folder.

A trigger is one `flow.triggers` entry, named with 2 to 64 lowercase letters, digits and `-`: `{ enabled, trigger, flow, step?, at?, count?, filter?, activeHours?, timezone?, maxRunsPerWindow?, models?, precheck? }`: `at` for a `schedule`, `count` (1 to 100 merges) for `merges`, `precheck` in the user scope only.

1. Read what this repository offers. `cedarloom triggers events --json` lists each event with its filter fields, whether the providers here report it (`supported`) and the labels here. `cedarloom flow list --json` lists the flows, and `cedarloom triggers list --json` the triggers already set. Pick an event with `supported: true` and only the filter fields it declares.
2. Draft the entry in your scratch folder. `flow` is the id of a flow of layer `builtin`, `extension` or `user`, the only ones a trigger starts, `builtin/implement` when the user names none. `schedule` takes `at`: `every 4h`, `daily 04:00`, `weekdays 09:00`, `Mon 04:00`, `2w Tue 04:00` or `1st 04:00`. `timezone`, an IANA name such as `Europe/Berlin`, holds for `at` and `activeHours`. `enabled` is true only when the user asks for it on.
3. Dry-run it: `cedarloom triggers preview <file> --json` takes the whole trigger as it will merge, all its fields, and shows what it matches now, or a schedule's next time. Exit 2 prints why the draft is refused: fix it and run it again. Skip steps 1 and 3 for `red-main`, `alerts` and `pull-requests`, whose events no draft may name: after the write, `cedarloom triggers test <name>` checks them.
4. Show the entry, its scope and the preview. Write only after the user says yes: `cedarloom config set --scope <scope> flow.triggers.<name> "$(cat <file>)"`, the file holding the entry as JSON, the entry being all that scope holds for the trigger after the change, as the write replaces it: the whole trigger for a new one, and for one another layer sets the scope's own fields with the change, such as `{ "enabled": true, "activeHours": "09:00-17:00" }` for a default trigger switched on there. After the write, show the saved trigger with `cedarloom triggers list --json`.
5. Other changes go through the command: `cedarloom triggers enable|disable|remove <name> --scope <scope>`, `cedarloom triggers test <name>` (a dry run of its guards) and `cedarloom triggers run <name>`, which starts a run now and only on the user's word.

Outside the project scope, `config set` in step 4 and `enable`, `disable` and `remove` in step 5 are the user's to run unless `cedarloom config show --json` gives `passes.configEdits` true, and for `pull-requests` always. Then, and where the guard refuses one, give the user the whole command to run in a terminal in the repository's folder, and check the result with `cedarloom triggers list --json` once they ran it.

Scopes: `user`, the default, holds for every repository; `local` for this repository, in the user config; `project` is the repository's `cedarloom.json`, which only switches a trigger off or narrows it. The default triggers `implement`, `refine`, `shape`, `red-main` (a red default branch), `pull-requests` (fixes of open pull requests, and reviews where its flow has a review step; only the owner changes it) and `alerts` (fixable security alerts) take only `enabled`, `flow` and `activeHours`, `alerts` also `waitHours` (hours to wait while Dependabot opened no fix); `maintain`, `backlog`, `maintain-merges` and `backlog-merges` also `at` or `count`, `timezone`, `maxRunsPerWindow`, `models` and `precheck`; `triage`, `triage-opened` and `analyze` the same without `models`, and no `at` for `triage-opened`.
