---
name: flows
description: "Creates or changes a flow template, one of its steps, or a flow.select rule that picks the flow a run follows. Use when the user asks for a new flow, a changed step, or for a kind of task to follow another flow."
disable-model-invocation: true
argument-hint: "[the flow, step or rule to create or change]"
metadata:
  writes: "After you approve it: a flow template through cedarloom flow save in the repository's .cedarloom/flows, only while the saved one is the one you previewed; or the scope's flow.select list through cedarloom config set. A template of your user folder you save yourself."
---

# Flows

Arguments: $ARGUMENTS, the change the user wants; without them, ask. Run every command from the repository's folder.

A flow is a template of steps a run follows. `flow.select` rules pick the flow of a run, and `flow.default` holds when none matches. A `flow` set on the trigger that starts the run (`flow.triggers.<name>.flow`) comes before both.

## A flow or one of its steps

1. Read. `cedarloom flow list --json` lists the flows with their layer. `cedarloom flow show <id> --json` prints a flow's steps and transitions, and a builtin one is the model for a new one. `cedarloom flow catalog --json` lists the skills, scripts, model roles, instruction files and `{{name}}` variables a step may name; an untrusted variable only reaches a worker's text, as data.
2. Draft it in your scratch folder: a new flow as a copy of the closest builtin one under its own id (lowercase letters, digits and `-`, without a prefix), a change from the flow's current file. A builtin flow and an extension's (`<extension id>/<name>`) are read-only: copy one to change it. Only a user flow may name an extension's skill. A project flow needs a review and may run only the scripts the catalog marks as safe for the watcher: leave out the steps the preview refuses, or give the user the command that saves it as a user flow.
3. `cedarloom flow preview <file> --scope <user|project> --json` checks it and lists the steps added, removed and changed, and the saved flow's `previousPlanHash`. Fix what it refuses.
4. Show that change. Save only after the user says yes: `cedarloom flow save <file> --expect <previousPlanHash, none for a new flow> --scope project --json`. A user flow may run a command on the user's machine, so only the user saves one: give them the same command with `--scope user` for their terminal, or the app's Flows page. It prints the saved id, file and planHash, or the command's refusal; a flow changed since that preview is not overwritten: preview it again.

## A chain

A chain runs two or three builtin, extension or user flows one after another: `{ schemaVersion: 1, id, name, description, chain: [<flow ids>] }`. Draft it as a flow, check it with `cedarloom flow validate <file> --scope user --json`, and show it. It lives in the user folder alone, so the user saves it: give them `cedarloom flow save <file> --expect <planHash of flow show, none for a new chain> --scope user`, or the app's Flows page.

Before the delete of a flow or chain, show the user the `usedBy` of `cedarloom flow show <id> --json`.

## A rule

1. `cedarloom config show --json` lists the rules in `flow.select`, each with its layer. A rule is `{ when: { risk?, labels?, paths?, repo? }, template, step? }`, and the first match wins, a later layer's first. A run follows a builtin, extension, user or project flow, and a project rule picks among them, but no extension's. A project flow, in the repository's `.cedarloom/flows`, never replaces a builtin or user flow of its id, and can only add or tighten steps: the gates of the config and the watcher's points hold it, so a loosening one is refused at the pick and the start.
2. Draft the scope's whole list in your scratch folder: that layer's rules with the change.
3. Show it. Save only after the user says yes: `cedarloom config set --scope <user|owner|local|project> flow.select "$(cat <file>)"`, the file holding the list as JSON, then show the merged rules with `cedarloom config show --json` (`flow.select`). A refusal writes nothing. An empty list `[]` clears the scope's rules. A project rule only tightens.

`flow.default` takes a builtin flow, in the user or local scope: `cedarloom config set flow.default <id>`. A user- or local-scope write, here and in step 3, is the user's to run unless `cedarloom config show --json` gives `passes.configEdits` true: give them the command.
