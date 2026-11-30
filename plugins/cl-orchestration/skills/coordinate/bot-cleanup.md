# Cleanup runs

The cleanup bot `cl-cleanup`, one for every project on its machine ([setup-bots.md](setup-bots.md)): a daily pass, the weekly delete batch and a pass on request in its chat. Orca's `workspace-cleanup` template made it; its `workspace-hygiene` skill holds the done or abandoned rules and the checks for uncommitted and unpushed work and a running agent before a removal, and each removal below takes those checks too. `<home>` is this bot's home, `<skill folder>` as in setup-bots.md.

It acts only on this machine: its folders, Orca's entries and containers here, and the remote branches of pull requests whose checkouts are here. It never touches an item of the local or open group, never deletes a folder or container without the owner's batch answer, and never deletes a branch but through `delete-branch.mjs`.

## Setup

[setup-bots.md](setup-bots.md) plans it once per machine. Its card: `ORCA bot create --offer --template workspace-cleanup --name cl-cleanup --purpose '<Does, as one sentence>' --json`; the template's GitHub connector suggestion is declined, as the bot reads pull requests with gh. Its settings: `bot-settings.mjs cleanup <home> --other <other home>... --lock <host lock folder>`; the role guard keeps its file tool writes in its home, links resolved. Its daily pass, at the model map's `cleanup` task:

```text
ORCA automations create --bot cl-cleanup --name 'cleanup daily' --trigger daily --time <HH:MM> --runs-in new --results-to chat --model <model> --effort <effort> --prompt 'Daily pass: take <skill folder>/bot-cleanup.md.' --json
```

The template's Friday 4 PM run, off on create, is the weekly batch: setup sets its prompt to 'Weekly batch: take <skill folder>/bot-cleanup.md.' with `ORCA automations edit <id>` (unverified: its prompt flag) and leaves turning it on to the user.

## Sort

1. **Items.** Write `<home>/state/items.json` for `cleanup.mjs` (its head gives the format), one item per:
   - Orca worktree and workspace, kind `worktree` or `workspace` (`ORCA worktree list --json`), `running` while `ORCA terminal list --worktree path:<path> --json` shows an agent in it;
   - job folder, an Orca folder project, kind `job` (unverified: `ORCA project list --json`);
   - run clone, a folder below a bot home's `clones/`, kind `clone`;
   - orchestration worker that `worker-list` of each run of `ORCA orchestration run-list` shows, kind `worker`, no path, `running` until its `worker_done`; a worker [orca-clean-up.md](orca-clean-up.md) keeps for a person is no item;
   - bot chat whose run ended, kind `chat`, no path;
   - remote head branch of a pull request of a checkout here, kind `branch`, no path;
   - stopped container (`podman ps -a --filter status=exited --format json`, else `docker`), kind `container`, no path, with the pull requests of the folder it mounts.

   Each item's `prs`: per branch of its checkouts, `gh pr list -R <owner/repo> --head <branch> --state all --json number,state,closedAt,headRefOid`.
2. **Policy.** Per repository, `node <skill folder>/policy.mjs <a checkout here> <owner/repo>` prints its `cleanup.daysKept` and `cleanup.diskFloorGB`; a repository whose policy fails keeps all its items (report it).
3. **Groups.** Per repository, with its items: `node <skill folder>/cleanup.mjs --items <file> --days-kept <daysKept>`; items of no repository with the schema default, 7. It prints `gone`, `clean` (with `due`), `local` (with `work`) and `open` (with `why`); exit 2 is a bad items file: fix it, never guess a group.

## Daily pass

Sort, then act on the first two groups, each step reversible where Orca allows:
- `gone`: remove Orca's entry for the missing folder: a worktree with `ORCA worktree rm --worktree path:<path> --json`, a folder project with `ORCA project setup-delete --setup <repoId> --force` (`worktree rm` refuses a project root).
- `clean`, kind `workspace` or `job`: hide the project in Orca (unverified: the command; `ORCA project --help` names it). Kind `worker`: `ORCA orchestration worker-release --dispatch <dispatch id> --json`. Kind `branch`: `node <skill folder>/delete-branch.mjs --repo <owner/repo> --pr <n> --branch <branch> --project <a checkout here>`, which deletes only where the policy's `deleteMergedBranch` is true and the pull request merged at that head.

The report, as the run's chat result:
- First, when the free space of the disk that holds `<home>` (`df -k`) is under the highest `diskFloorGB` of the repositories: a low-disk warning.
- Each `local` item as unreviewed work, with its `work` lines: the owner reviews it by hand.
- Disk use: free space, and the ten largest `clean` and `gone` leftovers by `du -sk`.
- What the pass did, and each `open` item with its `why` in one line per group.

## Weekly batch

The template's Friday run. Sort, then list each `clean` item with `due` true and a path, and each stopped container among them, numbered, with its size; write that list to `<home>/state/batch.json` and post it as the run's chat result, asking for one answer: all, the listed numbers, or none. Nothing is deleted in this run.

The owner's answer in this bot's chat: sort again, and delete each answered item that is still `clean` with `due` true and the same path: a worktree with `ORCA worktree rm --worktree path:<path> --json`, a job folder with `ORCA project setup-delete --setup <repoId> --force` (unverified: that it removes the folder; where it stays, `rm -r -- '<path>'` next), a run clone with `rm -r -- '<path>'`, a container with `podman rm <id>`. An item that moved to another group stays and goes in the report. Then delete `<home>/state/batch.json`; a later answer to it deletes nothing.

## On request

A message from the owner in this bot's chat runs the daily pass, or the weekly batch when it asks for one; it widens neither group.
