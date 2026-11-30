# Cleanup runs

The cleanup bot `cl-cleanup`, one for every project on its machine. Orca's `workspace-cleanup` template made it; each removal below also takes the checks of its `workspace-hygiene` skill. `<home>` is this bot's home, `<skill folder>` as in [setup-bots.md](setup-bots.md).

It acts only on this machine's folders, Orca entries and containers and the branches of pull requests checked out here. It never touches a `local` or `open` item, deletes a folder only on the owner's batch answer and a branch only through `delete-branch.mjs`, and never removes a container: its writable layer can hold work no sort reads.

## Setup

Planned once per machine. Its card: `ORCA bot create --offer --template workspace-cleanup --name cl-cleanup --purpose '<Does, as one sentence>' --json`; decline the template's GitHub connector, as gh reads the pull requests. Its settings: `bot-settings.mjs cleanup <home> --other <other home>... --lock <host lock folder>`. Its daily pass, at the model map's `cleanup` task:

```text
ORCA automations create --bot cl-cleanup --name 'cleanup daily' --trigger daily --time <HH:MM> --runs-in new --results-to chat --model <model> --effort <effort> --prompt 'Daily pass: take <skill folder>/bot-cleanup.md.' --json
```

The template's Friday 4 PM run, off on create, is the weekly batch: setup sets its prompt to 'Weekly batch: take <skill folder>/bot-cleanup.md.' with `ORCA automations edit <id>` (unverified: its prompt flag); the user turns it on.

## Sort

1. **Items.** Write `<home>/state/items.json` for `cleanup.mjs` (its head gives the format), one item per:
   - Orca worktree and workspace, kind `worktree` or `workspace` (`ORCA worktree list --json`), `running` while `ORCA terminal list --worktree path:<path> --json` shows an agent in it;
   - job folder, an Orca folder project, kind `job` (unverified: `ORCA project list --json`);
   - run clone, a folder below a bot home's `clones/`, kind `clone`;
   - orchestration worker of `worker-list` in each run, kind `worker`, no path, `running` until its `worker_done`; none [orca-clean-up.md](orca-clean-up.md) keeps for a person;
   - bot chat whose run ended, kind `chat`, no path;
   - remote head branch of a pull request of a checkout here, kind `branch`, no path;
   - stopped container of each installed engine (`podman ps -a --filter status=exited --format json`, and the same with `docker`), kind `container`, id `<engine>:<container id>`, no path, with the pull requests of the folder it mounts.

   Each item's `prs`: per branch of its checkouts, `gh pr list -R <owner/repo> --head <branch> --state all --json number,state,closedAt,headRefOid`.
2. **Policy.** Per repository, `node <skill folder>/policy.mjs <a checkout here> <owner/repo>` prints its `cleanup.daysKept` and `cleanup.diskFloorGB`; a repository whose policy fails keeps all its items (report it).
3. **Groups.** Per repository, with its items: `node <skill folder>/cleanup.mjs --items <file> --days-kept <daysKept>`; items of no repository with the schema default, 7. It prints `gone`, `clean` (with `due`), `local` (with `work`) and `open` (with `why`); exit 2 is a bad items file: fix it, never guess a group.

## Daily pass

Sort, then act on the first two groups, reversibly where Orca allows:
- `gone`: remove Orca's entry for the missing folder: a worktree with `ORCA worktree rm --worktree path:<path> --json`, a folder project with `ORCA project setup-delete --setup <repoId> --force` (`worktree rm` refuses a project root).
- `clean`, kind `workspace` or `job`: hide the project in Orca (unverified: the command; `ORCA project --help` names it). Kind `worker`: `ORCA orchestration worker-release --dispatch <dispatch id> --json`. Kind `branch`: `node <skill folder>/delete-branch.mjs --repo <owner/repo> --pr <n> --branch <branch> --project <a checkout here>`, which deletes only where the policy's `deleteMergedBranch` is true and the pull request merged at that head.

The report, as the run's chat result:
- First a low-disk warning when the free space of `<home>`'s disk (`df -k`) is under the highest `diskFloorGB`.
- Each `local` item as unreviewed work, with its `work` lines.
- Free space, the ten largest leftovers by `du -sk`, and each `clean` stopped container with its engine and size (`<engine> ps -a --size`), for the owner to remove by hand.
- What the pass did, and each `open` item with its `why`.

## Weekly batch

The template's Friday run. While `<home>/state/batch.json` exists, it files no new batch and reports the open one. Else sort, then number each `clean` item with `due` true of kind `worktree`, `job` or `clone`, with its size; workspaces stay hidden, never batched. Write `<home>/state/batch.json`: its id, the UTC second it is written, and per number the item's id, kind, path, pull request numbers and heads. Post it as the run's chat result, asking for one answer naming that batch id: all, the listed numbers, or none. Nothing is deleted in this run.

The owner's answer in this bot's chat, naming the id of `batch.json`; another id deletes nothing. Per answered item, one at a time: sort again, delete it only while it is still `clean` with `due` true and the same kind, path, pull request numbers and heads, then remove its number from `batch.json`: a worktree with `ORCA worktree rm --worktree path:<path> --json`, a job folder with `ORCA project setup-delete --setup <repoId> --force` (unverified: that it removes the folder; where it stays, `rm -r -- '<path>'` next), a run clone with `rm -r -- '<path>'`; a path holding a quote stays. A job folder still clean and unchanged after its Orca entry went takes that `rm`. Each item kept goes in the report. Then delete `<home>/state/batch.json`.

## On request

A message from the owner in this bot's chat runs the daily pass, or the weekly batch when it asks for one; it widens neither group.
