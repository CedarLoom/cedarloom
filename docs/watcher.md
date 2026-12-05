# The watcher

The watcher is a Node script in cl-orchestration that looks after your open pull requests while no session does. It runs no agent and spends no tokens until it starts a worker. Read this page to start it, stop it, configure it, or find out why it did or did not act on a pull request.

## Start and stop

A Claude Code plugin cannot put a command on your shell's PATH: a plugin's `bin/` folder reaches only the Bash tool inside Claude Code ([plugin components](https://code.claude.com/docs/en/plugins/components.md#executables)). Run the script with `node` and the plugins' folders, which `/plugin` shows (in the plugin cache, `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`, a folder that changes with each version):

```sh
node <cl-orchestration folder>/watcher/cedarloom.mts start --loader <cl-workflow folder>/skills/workflow/config.mts
node <cl-orchestration folder>/watcher/cedarloom.mts stop
```

- `start` checks the config once, starts the watcher in the background and prints its process id and log file. It refuses while a watcher runs. Nothing starts it on its own.
- `--loader` names cl-workflow's config loader: a plugin runs no other plugin's code but as a command, and a script cannot find another plugin's folder.
- `stop` is the kill switch. It ends the watcher, waiting for a poll that runs (killing it after 10 minutes), then stops every worker the watcher started, through the adapter. It prints what it stopped. A worker the adapter cannot stop (its `stop` fails, naming what to stop by hand) does not halt it: it stops the rest, lists each such worker under `notStopped` with the adapter's message and exits with status 1.
- The watcher keeps its files in `$XDG_STATE_HOME/cedarloom/watcher/` (`~/.local/state` when the variable is unset or not absolute): `watcher.log`, `jobs.json` (its workers) and `watcher.json` (its process).

## What it does

At start it catches up, then it polls every 3 minutes. For each repository in `watch.repos` it reads the config with `cedarloom.json` from the default branch, never from a pull request, and lists the open pull requests. Before its first poll of a repository it creates the labels `cl:session` and `needs-owner` there (`gh label create --force`, gray, with a short description), which resets the color and description of a label that exists. Until both labels exist it does nothing else in that repository, and tries again on the next poll.

It leaves a pull request alone when:

- it has the label `cl:session`: a session works on it. The workflow skill adds the label when it opens a pull request and removes it when the session ends, where the repository has the label.
- it has the label `needs-owner`: it waits for you.
- it is a draft, comes from a fork, or is a release-please pull request (head branch `release-please--*`).
- a follow-up worker the watcher started for it still runs.

Otherwise:

- **Follow-up.** A failed check (failure, time-out, startup failure, error), a merge conflict, or trusted text asking for changes starts a one-shot follow-up worker on the pull request's branch, through the [runtime adapter](runtime-adapters.md) (the plain adapter, headless `claude -p`). Once the worker runs, the watcher posts the comment `CedarLoom follow-up <n> of 2`, again on the next poll if that fails; a start that fails costs no attempt. The worker fixes and pushes. For a failed check in follow-up 1 whose logs show an infrastructure failure, it reruns the failed jobs once (`gh run rerun --failed`) instead; that rerun is the follow-up.
- **Two at most.** The watcher counts its `CedarLoom follow-up` comments. After 2, it starts nothing more and adds the label `needs-owner`.
- **Questions.** A worker runs headless and cannot ask. It writes its question into `.cedarloom/result.json`; the watcher posts it on the pull request and adds `needs-owner`, again on the next poll until both succeed. A worker of another adapter that reports `needs-you` gets the same, and counts as running until it ends.
- **Merge.** With nothing to follow up, `merge` on, every check on the head green (at least one), GitHub's merge state `CLEAN` (its required checks and reviews pass and the base is current) and the base the default branch, the watcher merges once it has seen the same head green on two polls in a row. It merges only a pull request whose author is the watcher's own gh login, a login in `trustedAuthors` (an app's pull request as `<app>[bot]`) or a code owner. The code owners come from the CODEOWNERS file on the default branch, the first of `.github/CODEOWNERS`, `CODEOWNERS` and `docs/CODEOWNERS`, as GitHub reads it: its `@login` entries and the members of its `@org/team` entries. Email entries count for nothing, and a team the watcher cannot read is left out and logged. Any other author's green pull request gets no merge and no label; the log says why. Follow-ups run for every author. Before the merge it lists the changed files in the clone and refuses a pull request that touches a sensitive path, with `needs-owner`. It reads the pull request once more (labels, draft, head, checks, merge state) and merges with `gh pr merge --squash --match-head-commit <head>`, never with `--admin` or `--auto`. If the command turned auto-merge on, it turns it off and adds `needs-owner`; a merge GitHub refuses (a repository without squash merges, say) gets `needs-owner` too.
- **Cleanup.** Once a pull request is merged or closed, the watcher stops its worker if it still runs and removes the worker through the adapter's `cleanup`. A worktree the adapter keeps (unpushed commits, say) stays listed in `jobs.json` for you to remove.
- **Worker cap.** Before each start the watcher runs the host capacity check of the coordinate skill's `host-capacity.mts` with its state folder as the host folder: memory, swap, load, disk and, where `cswap` is installed, the accounts' usage. `maxWorkers` replaces its "auto" ceiling. A `host.json` in the state folder takes the same settings as the bots' ([Host limit](../plugins/cl-orchestration/skills/coordinate/orca.md#host-limit)).

## Trusted text

The watcher acts only on text from you and your collaborators, as the bots decide it: the repository owner, a member or collaborator with write access (`gh api repos/<owner>/<repo>/collaborators/<login>/permission`), or a login in `trustedAuthors`, where review bots go. Other text is neither answered nor followed, and never reaches a worker's brief.

- A change request is a review that requests changes or comments with a body, an inline review comment, or a person's comment. A review bot's plain comment is its summary and starts nothing; neither does an approval.
- Only text after the last removal of `cl:session` and after the head commit counts, or, once a follow-up ran, after its comment instead of the head commit: a session or an earlier follow-up saw the rest, and text posted while a worker ran is newer than its brief.
- After the first follow-up, a review bot's text starts nothing, so its review of a follow-up's push does not start another.
- Text with the line `<!-- cedarloom: agent -->` is an agent's, which posts under your login: it never counts. The watcher and its workers end every comment with that line.

## Sensitive paths

The watcher never merges a pull request that changes, adds, removes or renames a file under a sensitive path. The built-in list is the bots' owner-only list in `policy.mjs`: `.github`, `CODEOWNERS`, `cedarloom.json`, `docs/agents`, `orca.yaml`, `.release-please-manifest.json` and the others there, every path with a segment such as `AGENTS.md`, `CLAUDE.md`, `.claude` or `.devcontainer`, container files and lefthook configs by name, and any path with a quote or control character. `sensitivePaths` adds to the list at every layer and removes nothing. An entry is a path from the repository root and covers everything below it (`infra`, `deploy/prod/`); a leading `/` or `./`, a `.` or `..` segment and wildcards are refused, since they would match nothing.

Under one gh login the watcher, the workers and you post as the same account, so a review comment cannot gate a merge: it is advisory. The hard gate is CI, GitHub's merge state and the sensitive paths. Protect the default branch with a ruleset that requires the checks.

## Config

The keys live in the config the cl-workflow loader resolves ([Model map](plugins.md#model-map)): the machine config `~/.config/cedarloom/cedarloom.json`, its `repos["<owner/repo>"]` section and the repository's committed `cedarloom.json`.

| Key | Layers | Default | Rule |
|---|---|---|---|
| `merge` | all three | `false` | `true` or `false`. On only where the machine config or its `repos` section turns it on and no layer turns it off: a committed `true` alone does not turn it on. |
| `sensitivePaths` | all three | none | A list of paths, added up over the layers and to the built-in list. |
| `trustedAuthors` | all three | none | A list of logins whose text counts and whose pull requests may merge; the last layer that sets it wins. |
| `maxWorkers` | machine config only | `"auto"` | `"auto"` or a whole number from 1 to 64. |
| `watch` | machine config only | no repositories | `{ "repos": { "<owner/repo>": "<absolute path of its clone>" } }`. The clone's `origin` must name that repository. |

- A machine-only key in the `repos` section or in `cedarloom.json` is refused.
- The project bot's `merge` object in `cedarloom.json` counts as its `allowed` value, and its `merge.ownerOnlyPaths` as sensitive paths. The bot's reader refuses a committed `merge: true` or `false` and a top-level `sensitivePaths`: keep those in the machine config while a bot reads the repository.
- Do not watch a repository a project bot works: the watcher knows none of the bot's other limits (`autoMergeMax`, `riskyPaths`, `review.reviewer`) or its labels.

```json
{
  "merge": true,
  "maxWorkers": 2,
  "trustedAuthors": ["coderabbitai[bot]"],
  "watch": { "repos": { "owner/repo": "/home/me/src/repo" } }
}
```

## Limits

- Polling only; ready issues, schedules, cleanup and alerts come later.
- The newest 200 open pull requests of a repository only; the log says so when it reaches 200.
- One adapter, the plain one: workers run with your Claude Code settings and model.
- Each open pull request costs about five GitHub API calls per poll; with `merge` on, each CODEOWNERS team costs one more per repository and poll.
- The head commit's date comes from its committer, which a push does not set.
- A comment posted between the poll that starts a follow-up and its `CedarLoom follow-up` comment reaches neither that worker nor the next one.
- `stop` stops the workers in `jobs.json` only. A watcher killed by `stop` after its 10 minutes, during a start, can leave a worker that `jobs.json` does not list.
