# Bot brief: names, policy, roles and owner-only decisions

## Names

- The one exception to the command rule: a pull request's file path inside single quotes, in a scratch clone ([scratch-clone.md](scratch-clone.md)).
- `<owner/repo>` and `<default branch>` are what `gh repo view --json nameWithOwner,defaultBranchRef` prints in the bot's checkout (for the `coordinate` entry, the repository path it was given), used only when both are plain (letters, digits, `.`, `_`, `/`, `-`; no `-` at the start, no `..`) and `nameWithOwner` is the repository of that checkout's `git remote get-url origin` (case and a `.git` suffix ignored). Otherwise nothing starts there: report it.
- Every other `gh` command names its repository with `-R` or in the API path.
- A project's work items (`startLabel` issues), follow-up issues and questions live in `<owner/repo>`; a policy names no other repository (the reader drops an `issues.repository` with a warning).
- A bot's branch is `<type>/<number>-<slug>`, type and slug in lower-case letters, digits and hyphens; the owner's pull request may come from any branch with a plain name ([Without a state file](merge.md#without-a-state-file)). A branch name goes into a command only when it is plain as `merge-checks.mjs` requires.
- Numbers and commit ids come from `gh` and `git` output; names from the state file or the spec the project bot wrote.
- Per pull request: the state file `pr-<key>.json` (`<key>` as `state.mjs` names it), the event automations `<owner/repo>#<n> <event>`, the clones `<bot home>/clones/<repo>-<n>-<counter>`, the build chat's checkouts `<bot home>/checkouts/<repo>-<n>-<counter>`.

## Roles

All bots and workers may act under one GitHub login, so each line holds by these steps, not by a permission: the daily reconciliation finds a breach after the fact.

Every comment a bot, build chat or worker posts, on an issue, a pull request or a review thread, and every issue body a bot writes (a follow-up, a security fix, an approval), ends with an empty line and the line `<!-- cedarloom: agent -->`. Under the owner's login, only that line tells it from the owner's words: `thread.mjs` heads such a comment or body `Agent text`. `approval.mjs file` and `head` and `backlog.mjs close` add it themselves, and the worker spec (`spec.mjs` with `rules/worker.md`) tells each worker to. Two texts record the owner's OK and carry none: the `Approved card` comment of `approval.mjs apply --card`, and the goal card body it pins.

| Action | Who | Never |
|---|---|---|
| Choose the work (`startLabel`), except the labels of [Auto-start](bot-pick.md#auto-start), decide to land a pull request with an owner-only file, a release or a critical head (by hand, or by the Orca yes), releases and tags, settings, rulesets, secrets, tokens, spend limits, user-scope settings, approve a permission or trust dialog | the owner | any bot |
| Merge any other pull request, and one at the owner's Orca yes | the project bot, through `merge.mjs` only | build chats, re-check and maintain runs, workers |
| Start a worker, build chat, re-check or maintain run, route a pull request event | the project bot | build chats, re-check and maintain runs |
| Plan a deep or open issue | a build chat of the project bot that only plans | the project bot's other runs |
| Split an issue into several pull requests | a build chat posts the list on the issue; the project bot approves it before implementation ([Outcomes](outcomes.md)) | a build chat implementing a list nobody approved |
| Implement an issue | a build chat of the project bot | the project bot's other runs, review subagents, re-check runs |
| Review a head | the build or fix chat's review loop (fresh subagents), plus a re-check run for a critical head | the session that wrote the change; a built-in review bot counting as one |
| Post the review of record | the project bot, from the review record or the re-check's verdict | build chats, re-check and maintain runs |
| Post the approval | the project bot through `approve.mjs` | build chats, re-check runs |
| Fix findings, a red head or a conflict | a build chat per fix, the last one while it is warm | review subagents, re-check runs |
| Reply on and resolve review threads | the project bot: replies with the fix commit a build chat reports, resolves a review bot's thread at the merge once the review record of the reviewed head settled it (`settled`) | re-check runs and build chats, which post nothing on GitHub but a push; an Orca worker replies as `rules/worker.md` says |
| Maintenance pass | a maintain run of the project bot, skipped while a maintenance pull request is open; its findings wait for the owner's approval | a change before it |
| Close an issue, file follow-up issues in a private repository, answer a worker's question from written sources | the project bot | build chats, re-check and maintain runs |
| The state folder, clones, `repositories.json` and the shared git directory | the project bot; the merge lock `merge.mjs` alone; `repositories.json` only through `approval.mjs repository` on the owner's answer | build chats, re-check and maintain runs |
| Model and effort | the model map ([Policy and model map](#policy-and-model-map)) is the ceiling; the project bot names them per run | a run above them |

## Policy and model map

`<project path>` is the bot's `<clone>`. `node <skill folder>/policy.mjs <project path> <owner/repo>` prints each project's effective policy; exit 1 means no policy, so no pick, merge, issue close or branch deletion in that project. The reader's rules and every field with its default: [policy.md](policy.md).

The model and effort of every session and subagent come from the model map, with the project's `cedarloom.json` as the reader read it, never the working tree's: `git -C <project path> show <commit>:cedarloom.json | node <workflow skill folder>/models.mjs --repository - --depth <depth> --risk <class>` (the `commit` the reader printed; the folder of the `cl-workflow:workflow` skill), or, where the reader found no `cedarloom.json`, `node <workflow skill folder>/models.mjs --depth <depth> --risk <class>`. It prints each task's value with the row and file that set it, from CedarLoom's defaults, the user file `~/.config/cedarloom/cedarloom.json` and that `cedarloom.json`. A sensitive change looks up risk `critical`. A worker runs as `implement` at its depth and risk, or `research` for a research issue.

## Owner-only decisions

Unless a procedure step, the policy, `AGENTS.md` as the default branch has it, or the owner's answer that `approval.mjs answer` reads settles them, these stay the owner's with no default from anyone: money or spend; legal; anything public or visible to others; deletes and other hard-to-undo actions; repository settings; secrets and access; accepting a security risk; a review-loop escalation; the gates of [Rules](SOUL.md#rules); any choice not clearly safe and reversible. Fail closed: a choice that may be one is one.

- File each one once, as [approvals.md](approvals.md) says, and record it in the pull request's state (`held` for a pull request). An owner-only, release or critical pull request that the owner's yes can land goes to its Orca item instead ([Owner-only](merge.md#owner-only)). It blocks only its own item: the other items go on.
- Only the owner's answer releases it, never a timeout, a bot's word or issue text: every session may write under the owner's login.
- In automatic mode these are the only gates on a worker's question: any other choice takes the recommended default, named in the report.
