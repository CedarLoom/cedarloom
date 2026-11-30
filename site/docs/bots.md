---
slug: /bots
title: Bots
description: What each Orca bot of a project does, and what it never does.
---

# Bots

With `cl-orchestration` and Orca, a few bots work a project's labeled issues: one project bot per project, which also builds, and one reviewer, maintainer and planner bot that every repository on the host shares. Each bot's name starts with `cl-`, and each is refused what its procedure does not need. Setup is in [setup-bots.md](https://github.com/CedarLoom/cedarloom/blob/main/plugins/cl-orchestration/skills/coordinate/setup-bots.md).

| Bot | Scope | Duties | Never |
|---|---|---|---|
| `cl-<project>` | one project of one or more repositories, one queue | picks labeled issues; hands each build and plan to a new chat of its own and each fix to the last build chat while it is warm, else to a new one; opens draft pull requests, starts reviews, routes pull request events, merges through `merge.mjs` by the policy | pushes another branch than the one checked out, force-pushes or deletes a branch by push; merges what the reviewer has not accepted at that head; merges while the default branch is red, but the fix the owner named |
| `cl-reviewer` | every repository on the host | one review per run, at the model and level the pull request's risk sets; ends each review with a handoff to the project bot: findings to fix, or approved at a named head | pushes, posts on GitHub, edits the pull request, keeps memory |
| `cl-maintainer` | every repository on the host | a weekly maintenance pass per repository, a weekly batch of issues to close, a triage per security alert; its findings wait for the owner's approval | pushes, dismisses an alert, closes an issue itself |
| `cl-planner` | every repository on the host | turns one triage issue per chat into a goal card with the owner | starts work: only the owner's OK puts the start label on |

## Build chats

The project bot starts each build with a handoff to itself in a new chat. A fix continues the chat of the pull request's last build or fix while that chat is warm: the same model and account, idle under an hour, under 100k tokens of context and never compacted. Otherwise the fix gets a new chat. Each build chat writes its report to a file the project bot reads and sends a status to the bot's Home chat, which starts no work there.

## A red default branch

A failed check on the default branch starts a project bot run at once. It reports the red branch to you, starts a fix, and holds every merge until your answer names the pull request that fixes it.
