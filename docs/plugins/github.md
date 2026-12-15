# GitHub

This page of [the plugin](index.md) states the GitHub guard, GitHub texts, review threads, waiting on checks and untrusted input.

## GitHub guard

The GitHub guard keeps the owner's GitHub steps out of every session with `features.guard` on, subagents included, on each [agent](index.md#agents). Its `PreToolUse` hook for the shell tools refuses these `gh` and `git` calls and names what it refused:

- Merges outside the merge path: `gh pr merge`; a `gh api` write to `pulls/<n>/merge`, `merges` or a review's `dismissals`; the GraphQL mutations `mergePullRequest`, `mergeBranch`, `enablePullRequestAutoMerge`, `enqueuePullRequest` and `dismissPullRequestReview`, wherever the tool command holds both the word `mutation` and the mutation's name. A GraphQL query the guard cannot read is refused too: one gh reads from a file or stdin (`--input`, `-F query=@<file>`), one the shell fills in (`-f query="$(cat q.graphql)"`, `-f query="$Q"`), or a `-F query=` value with a placeholder gh fills in (`:branch`, `{owner}`). `cedarloom merge` without `on` or `off` is refused too, also through a runner such as `node`, `npx` or `pnpm` (`node cli/src/cedarloom.mts merge`, `npx @cedarloom/cli merge`): it merges pull requests, and only you answer its question. The [watcher](../watcher/index.md) merges through its own merge step; no hook sees its `gh` child processes.
- Releases: `gh release create` (also `new`), `edit`, `delete`, `upload` and `delete-asset`; `gh workflow run`; a `gh api` write to `releases` or a `dispatches` endpoint.
- GitHub admin operations: `gh repo edit`, `delete`, `archive`, `unarchive` and `rename`; `gh repo deploy-key add` and `delete`; `gh ssh-key` and `gh gpg-key` `add` and `delete`; `gh secret` and `gh variable` writes; a `gh api` write to the repository itself or its transfer, branch protection, rulesets, collaborators, invitations, webhooks, deploy keys, environments, secrets, variables, Actions permissions, Pages or security settings, to the account itself or any of its `user` endpoints, such as SSH, GPG and signing keys, and to an organization's settings, members, teams, webhooks, rulesets, secrets and variables; the GraphQL mutations that change branch protection rules, rulesets or the repository.
- Removals without your consent: [Removals need your consent](#removals-need-your-consent).
- The gh token: `gh auth token`, `login`, `refresh`, `logout`, `switch` and `git-credential`, and `gh auth status` with `-t` or `--show-token`. `gh auth status` alone passes. Also `git credential fill` (`git-credential fill`) and a credential helper's `get` (`git credential-<helper> get`, `git-credential-<helper> get`, the helper name in any letter case), which print the stored credentials, the gh token among them where gh is git's helper. A git alias that `-c alias.<name>=<value>` sets for the call's subcommand, or that `git config` stores, is judged as the call it runs; one `--config-env` sets is refused, as its value is not readable.

One dispatch passes in Claude Code and OpenCode: a tool command that is exactly `gh workflow run <file> --ref <branch>` (or `--ref=<branch>`), for a `<file>` on the `dispatchWorkflows` list of the user or local config ([Config](../watcher/config.md#keys)). The command holds no other option, no other command and no character a shell expands. `<branch>` is a branch of `origin` that this clone has fetched or pushed, no tag of that name exists here, and it is neither `HEAD` nor a name that starts with `refs/`, `heads/`, `tags/` or `remotes/`. It differs, ignoring case, from the default branch: the existing branch of `origin` that `origin/HEAD` names. The clone has one remote, `origin`, and no `gh repo set-default` choice other than `origin`. The hook's environment sets none of `GH_REPO`, `GH_HOST`, `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS`, and each folder the hook input names (`cwd`, OpenCode's `workdir`) is the hook's own. Any other dispatch, or a check that fails (no `origin/HEAD`, git missing or failing), is refused; so is every dispatch in Codex and Antigravity, whose hook input does not name the folder the command runs in. A clone without `origin/HEAD`, such as one the watcher makes, needs `git remote set-head origin -a` first. `origin/HEAD` is local: after the default branch is renamed on GitHub, it and an unpruned branch of the old name stay until `git remote set-head origin -a` and `git fetch --prune`. The dispatch runs the workflow file as it is on that branch, so a listed workflow runs whatever the branch puts in it.

A `gh api` call is a write when its method (`-X`, `--method`) is not GET, or when it sends fields (`-f`, `-F`, `--input`) without a method. The owner takes each refused step on GitHub.

A call that only prints help passes: `gh help <command>`, and a refused call with `--help` or `-h` as its own word, before `--`, without `--help=` and not right after an option, a word holding `<` or `>` or a word the shell fills in. Under `gh auth` and `gh repo edit` only `--help` counts, since there `-h` is `--hostname` or `--homepage`.

- The hook splits the command at `;`, `&`, `|`, parentheses, newlines, backticks, `$(`, `${ ` and `${|`, reads quoted words whole, decodes the escapes of `$'...'` as bash does, and reads a substitution inside double quotes and each here-document line as a command too. Here-document bodies are data where every command of the line is one that runs no file or text it is given: `cat`, `tee`, `gh`, `git` (without `-c` or `--config-env`), `jq`, `node`, `python`, `python3`, `cd`, `mkdir`, `echo`, `printf`, `true`, `false`, `test`, `ls`, `rm`, `mv`, `cp`, `touch`, `chmod`, `head`, `tail`, `wc`, `grep` and `diff`, named without a path, with no assignment before it and no option on a wrapper (`sudo tee` is one, `sudo -u x tee` is not); of an unquoted body it then reads only the substitutions (`$(`, `${`, backticks). Bodies stay commands where the line also has a parenthesis, a backtick, `$(` or a `${` other than `${name}` outside quotes, or a substitution inside double quotes holding a quote, a backslash, a backtick, `#`, `<<` or `case`; where a delimiter holds more than letters, digits, `_`, `.` and `-` or is written with `$'` or `$"`; or where a row of an unquoted body ends in a backslash. The same holds inside a substitution in double quotes when the line around it has none of these, and every shell reading agrees; a text read again (`sh -c`, `eval`) reads every body as commands. It takes each redirection and its target out of the command, also `2>&1`, `&>`, `>|`, `{name}>` and one written against a word (`merge>x`). It reads descriptor digits, `{name}>`, `&>` and zsh's `>!` as bash 4 or later, bash 3.2, zsh, ksh93 and dash each do, and refuses a call that any of these readings refuses. It reads `gh` after env assignments, shell keywords (`do`, `then`, `{`) and the wrappers `env`, `command`, `exec`, `builtin`, `nohup`, `nice`, `stdbuf`, `watch`, `sudo`, `time`, `timeout` and `xargs`, and reads the text of `sh -c` (also `bash`, `zsh`, `dash`, `ksh`, `pwsh -Command`), `env -S`, `watch`, `eval` and `Invoke-Expression` again. It also reads a gh call as gh finds its subcommand: an option before the subcommand takes the next word as its value. It splits PowerShell commands by shell rules, so a backslash before a closing quote can hide what follows.
- It refuses only what it recognizes, and fails closed: an error of its own refuses the call, and so does a hook that cannot start, except in Codex, which documents no setting for it, and in Antigravity when its wrapper cannot start either, as on a Node.js below the floor ([Agents](index.md#agents)). It refuses a command it cannot read within a fixed budget of scanned characters, such as one of more than about 400,000 characters or a here-document with many substitutions, and asks for shorter commands. A config it cannot load fails closed: the guard runs as if `features.guard` were on, lets no dispatch through, warns the user with the error and adds to each refusal that its config did not load.
- It is no security boundary: it stops a session that forgets, not one that works around it. It does not stop a gh alias (`gh alias set`), a shell alias, a git alias stored before the command or set through `GIT_CONFIG_*` variables, a script run by another tool call, an interpreter's own code (`node -e`, a here-document fed to `node` or `python`), a word the shell or `xargs -I` fills in or expands (`gh $c merge`, `${c:-merge}`, `{merge,x}`, a glob), a command run by a program the hook does not read (`fish -c`, `find -exec`), another command's output piped into a shell (`echo gh pr merge 1 | sh`), or text typed into another terminal. It refuses no `git push` and no `gh api` write to `git/refs`, and no review post: under one gh login any session can post an approval, so required checks and the sensitive paths are the hard gate. The binding layer is the repository's rulesets on GitHub (pull requests and checks required on the default branch, release tags protected) and who holds the gh login.

### Removals need your consent

A session removes no issue and no requirement without your consent. The guard refuses, unless `allowRemovals` is on:

- Closing an issue as not planned or as a duplicate, and deleting it: `gh issue close` with `--reason` other than `completed` or with `--duplicate-of`, `gh issue delete`, a `gh api` write of an issue's `state_reason` other than `completed` or `reopened`, and the GraphQL mutations `closeIssue` with `NOT_PLANNED`, `DUPLICATE` or `duplicateIssueId`, and `deleteIssue`.
- An issue body edit that drops Done when items. Only `gh issue edit <n> -R <owner/repo> --body-file <absolute path>` (with `--title` at most) can pass: it does while the new body has at least as many Done when items as the issue's. Any other body edit is refused: `--body`, a `gh api` write of an issue's `body` or from `--input`, GraphQL `updateIssue` with a body.
- Setting `cl:removal-ok` from a session: `gh issue edit --add-label`, `gh issue create --label`, or a `gh api` write that names it on an issue or its labels. The guard refuses the same for `cl:plan-accepted`, which accepts a [plan issue](questions.md#plan-issues), and `cl:uncapped`, which lifts a task's usage caps, with `allowRemovals` on too, also as `gh pr edit --add-label` and `gh pr create --label`, and a `gh api` write of an existing issue or its labels from `--input`, whose labels it cannot read.

You consent per issue by adding the label `cl:removal-ok` on GitHub. Then a tool command that is exactly `gh issue close <n> -R <owner/repo>` with `--reason`, `--duplicate-of` or `--comment`, or the body edit above, passes for that issue. The command holds no other option and no comma or character a shell expands; the guard reads the issue's labels with `gh issue view`, and a failed read refuses. The label stays until you remove it. A duplicate close of that form also passes without the label once the canonical issue (`--duplicate-of`, same repository) holds each Done when item of the duplicate as text, else its whole body, else its title.

The guard reads label names, not label IDs or files: a GraphQL label mutation, a label rename or a new issue's labels from `gh api --input` can still set `cl:removal-ok`, `cl:plan-accepted` or `cl:uncapped`; a plan filed already accepted is not run ([Plan issues](questions.md#plan-issues)), and the watcher ignores `cl:uncapped` added while a job of its task ran. To let sessions remove without asking, set `"allowRemovals": true` in the user config ([Config](../watcher/config.md#keys)), off by default; only the user config sets it. The [backlog skill](../skills.md)'s `bl apply` and the watcher run gh as child processes, which no hook sees: the skill asks you before it closes, and its autonomous, recurring and scheduled runs only file a plan issue, which `bl apply --apply` enforces by refusing those modes.

## GitHub texts

Agents write GitHub texts as field values; one script fills the template of the text's kind, lints it and writes the file for `--body-file`.

```sh
node plugins/cedarloom/skills/workflow/scripts/text.mts <kind>                          # the kind's fields and limits, as JSON
node plugins/cedarloom/skills/workflow/scripts/text.mts <kind> <fields file> <out file> [--issue <issue body file>] # fill, lint, write
node plugins/cedarloom/skills/workflow/scripts/text.mts pr [<fields file> <out file> [--issue <issue body file>]] # a pull request: its template's sections, or fill and check
node plugins/cedarloom/skills/workflow/scripts/text.mts check <file> [<template file>] [--issue <issue body file>]  # lint a text from a project's own template
node plugins/cedarloom/skills/workflow/scripts/text.mts template issue <owner> <out file>      # write the template a work issue starts from
node plugins/cedarloom/skills/workflow/scripts/text.mts ready <file> [--red-first]        # check an issue body against the rules of a ready spec
```

- Kinds: `goal` and `bug` (issues), `pr`, `review` (findings or the answers to them), `comment` (item comments and reports), `question` (the question tool and an item ask, as JSON with both forms), `release`.
- Each kind opens with its summary: the result, decision or request. Then come what changed and why, the evidence, open points and reference detail.
- The `comment` and `review` kinds take `agent`: `yes` for a comment posted under the owner's login, which then ends with the agent line.
- `check` skips each line that the template file also holds: that text is the project's. A template with an empty closing line (`Closes #`) needs the text to fill it as `Closes owner/repo#number`, or say `None`.
- The `pr` kind's `closes` is required: the task's issue as `owner/repo#number`, or `none` for a task without one.
- The `pr` kind's optional `done` holds one row per Done when item of the task's issue: `met` or `not met`, the item and its evidence, rendered under `## Done when`. With `--issue`, a `pr` fill and `check` exit 1 when the done rows, `done` or the list items of the text's Done when part, are not as many as the issue's Done when items, naming both counts. `--issue` goes with no other command.
- `ready --red-first`, run in a clone and once the rules pass, runs each done item's check with `/bin/sh` in a detached worktree of `origin/HEAD` as last fetched, in order, and removes the worktree after. It exits 1 when every check passes there, since the body then describes work already done, and 0 at the first check that fails. A check that keeps existing behavior may pass. A check over 60 seconds is stopped with the processes of its group and exits 1 as too slow. Its git calls run without hooks and refuse a clone whose own git config sets a command, as the watcher's do. A check gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR` and `TZ` from the environment, and no input or terminal. It runs the commands of the issue body, which its author can edit after the label: run it only on a body you trust, or in a sandbox. The watcher never passes the flag.
- `pr`, run in the checkout's root, finds the repository's own pull request template, a `pull_request_template.md` in `.github/`, the root or `docs/` in any case. Without it, it reads the owner's default from the same places of `<owner>/.github` through `gh api`, the owner taken from the checkout's GitHub `origin`. Without either, it is the `pr` kind. It reads a template with Windows line ends as one with Unix ones. With a template, `pr` alone prints where it came from and its sections, each heading with the template's text under it, the text above the first heading as `(top)`. Its fields file then maps section names (case aside) to their text: each replaces the text of its section, and a section left out keeps the template's text. A `Done when` field adds a `## Done when` section at the end where the template has none; any other name without a section is a problem that names the template's sections. The filled body gets the `check` below against the template, `--issue` included; exit 0 prints the out file and where the template came from. A failed read of the owner's templates exits 2 with gh's message.
- `template issue`, run in the checkout's root, writes the repository's own `.github/ISSUE_TEMPLATE/work.md`, in any case, else the owner's default from the same place of `<owner>/.github`, its YAML front matter left out. The written file is the run's copy: read it once per run. Exit 1 writes nothing and prints why: no template, the repository's own issue templates without `work.md`, or a failed read with gh's message; the agent then writes the kind.
- Neither reads a template through a link, at the file or a folder of the checkout. A closing line left as `Closes #` fails `check` even with a `None` elsewhere.
- Exit 0 of a fill or `template` writes the file and prints its path (`template` and a `pr` fill from a template add where it came from); it never writes through a link at the out file itself. Exit 0 of `check` writes nothing. Exit 1 prints one line per problem and writes nothing. Exit 2 is a usage error or a file it cannot read.
- The lint refuses:
  - a missing or unknown field, a list outside its item range, a value over its word limit;
  - AI attribution, an em dash, an emoji or emoticon;
  - a `#number` without `owner/repo` before it;
  - a sentence of at least 6 content words said again word for word (case, spacing and closing punctuation aside).
- The lint warns, on a `warning:` line that changes no exit code, about two sentences of at least 6 content words that share 80% of them: the same fact twice, or two opposite facts ("grants", "denies").
- Word counts skip code blocks; a code span or a URL counts as one word.
- The goal kind also refuses a filled text over 200 words (its headings count) and a Done when item without `Check:` and a command in a code span.
- `ready` checks an issue body, from the goal kind or a project's template, against the rules of a ready spec ([0007](../decisions/0007-specs-checked-once-when-written.md)). It reads Size and Starts after from a `**Size:**` or `**Starts after:**` line, else from a GitHub issue form field labeled exactly `Size` or `Starts after`, whose value is on the lines below its heading. It refuses a Size other than `S` or `M`, over 200 words as the lint counts them, Done when items other than 1 to 4 or one without `Check:` and a command in a code span, a line outside code, headings and tables aside, ending in `?` (an open decision), an HTML comment (`<!--`) outside code, and a Starts after line with no item or with an item that is neither a UTC time nor a pull request ([Starts after](../watcher/start-order.md#ready-issues)). Exit 1 prints one line per problem.
- The question kind also refuses a question over 140 characters and a `where` that names the thing by an ID alone. It refuses an issue, commit or task ID in the question or an option label.

## Review threads

Sessions and the watcher's follow-up workers read, answer and resolve review threads through one script, run from a clone of the repository (gh picks the repository from it, or from `GH_REPO`).

```sh
node plugins/cedarloom/skills/workflow/scripts/threads.mts list <pr>                     # the unresolved threads, as JSON
node plugins/cedarloom/skills/workflow/scripts/threads.mts reply <pr> <comment id> <file> # post the file's text as a reply
node plugins/cedarloom/skills/workflow/scripts/threads.mts resolve <thread id>...         # resolve threads
```

- `list` prints each thread by its opening comment: `id` (the thread), `comment` (the comment id `reply` takes), `path`, `line` (GitHub's thread line, which may be null), `outdated`, `author` (an app as `<slug>[bot]`), `bot`, `url`, `body`. The watcher reads the threads with the same query.
- `reply` ends the text with the agent line, once, and prints the reply's URL.
- Exit 2 is a usage error or a reply file it cannot read; a failed gh call exits 1 with gh's message.

## Waiting on checks

Workers and the watcher's follow-up workers wait on a pull request's checks with one script, run from a clone of the repository or with `-R`.

```sh
node plugins/cedarloom/skills/workflow/scripts/wait-checks.mts <pr> [-R <owner/repo>]
```

- It reads the checks of the pull request's head every 30 seconds and prints nothing until each has ended.
- Then it prints one line per failed or cancelled check: its workflow and name, and its Actions run id for `gh run view`, else its link. A check that failed to start or went stale counts as failed.
- Exit 0: every check passed or was skipped. Exit 1: one failed or was cancelled. Exit 2: a usage error, a failed gh call, or no check reported within 10 minutes.

## Stale work

Before the review and before the pull request, a session whose task has an issue checks that no one else has done the work, in its branch's checkout.

```sh
node plugins/cedarloom/skills/workflow/scripts/stale.mts <owner/repo#n>
```

- Exit 1, with the reason: the issue is closed, or an open or merged pull request of the repository closes it from another branch whose head is not the checkout's HEAD or before it. The task ends as done.
- Otherwise it fetches the default branch and prints its commits since the merge base that touch a file the branch changed, one line each, and exits 0. Listed commits mean the session merges the default branch in.
- Exit 2: a usage error, an issue that does not exist, or a failed gh or git call.

## Untrusted input

The [watcher](../watcher/index.md) passes workers only issue and pull request text by trusted authors: the repository owner, the config's `trustedAuthors`, and members or collaborators with `admin` or `write` on the [permission endpoint](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user); a failed lookup passes nothing.

| Text | How it reaches an agent |
|---|---|
| Issue title, body and comments | the watcher writes a build worker's trusted thread into the brief's `Thread:` block in code (`watcher/ready.mts`), counts the comments left out, and starts nothing for an issue whose body's author is not trusted. A body or comment with the line `<!-- cedarloom: agent -->`, which every worker post ends with since agents post under the owner's login, is headed `Agent text` |
| Review comments and threads | the watcher passes the trusted ones to the worker it starts for a follow-up |
| Any other comment or review | not passed: `instructions/worker.md` tells workers to read none themselves |

Run unattended CedarLoom work only in an isolated environment: a dedicated machine or VM you can restore, or a [dev container](https://code.claude.com/docs/en/devcontainer), with scoped tokens.
