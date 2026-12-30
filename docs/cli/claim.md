# cedarloom claim

## `cedarloom claim <ref> --owner <name> [--json]`

Claims an open issue for a worker outside the watcher through the configured `IssueProvider` via the plugin's `issue.mts`: it adds the session label (`cl:session`) and posts one agent comment with the owner and the time.

- Running it again is the heartbeat: it posts a new comment. The watcher removes `cl:session` from a claim that no worker, flow run or take holds and that has had no heartbeat for `sessionHours`; a claim with no owner comment counts from its label time.
- Needs an issue provider that tells who wrote a claim: `github`, or the host the repository itself lives on (GitLab, Gitea, Forgejo or Azure DevOps); not Jira, Linear or another host's tracker, whose accounts are not the repository's. Refuses an issue that has the session label without this owner's claim since it was last added, with exit 2. Only a claim comment by an owner, member or collaborator counts on GitHub, and elsewhere one by an account with write access to the repository. `<name>` is letters, digits, `.`, `_` and `-`, up to 64.

## `cedarloom claim release --owner <name> [--repo <repo>] [--json]`

Removes the session label from every open issue of the repository (by default this clone's origin) whose newest claim is the owner's, and posts a comment on each.
