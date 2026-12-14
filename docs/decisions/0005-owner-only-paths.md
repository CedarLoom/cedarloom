# 0005: Owner-only paths, the watcher's own code among them

## Context

Where `merge` is on, the watcher merges pull requests on its own. You, the watcher and every worker post under the same gh login, so a review comment or an approval cannot gate a merge ([Trust boundaries](../architecture.md#trust-boundaries)).

Some files run code in CI with its secrets or on your machine, or decide what a merge needs and who may merge. The watcher's own code decides which work starts, which text counts and what merges. A worker that changes it could change the rules that judge its own pull request.

## Decision

- The watcher never merges a pull request that changes, adds, removes or renames a file under an owner-only path. It labels the pull request `needs-owner`, and you merge it.
- The built-in list is `OWNER_ONLY` and `OWNER_ONLY_NAMES` in the watcher's `policy.mjs`, plus the name and character rules in `merge-checks.mjs` ([Sensitive paths](../watcher-follow-ups.md#sensitive-paths)). `sensitivePaths` adds to it at every config layer and removes nothing.
- The watcher's own code is an owner-only path as a whole, not only its merge code. The owner merges every change to it.
- Text agents only read, such as `AGENTS.md`, `CLAUDE.md` and `docs/agents`, is no owner-only path: a change to it merges on green like product code. A `.claude` folder stays owner-only as a whole: skill and subagent front matter there can run commands.

## Consequences

- Every pull request that changes the watcher waits for you, a small fix too.
- A change to the watcher reaches a running watcher only through a pull request and a release you merge.
- No config layer can shrink the list, so a cloned repository cannot weaken it.
- The list also names each file outside the watcher's folder that its merge decision runs, such as `hooks/git-program.mts` and `skills/workflow/config.mts`. A new such file joins the list in the same pull request.

## Rejected options

- **The watcher merges its own code once CI is green.** A worker could change the checks that judge its own pull request. That would weaken a trust boundary.
- **Only the merge code is owner-only.** The rest of the watcher decides what starts, which text a worker gets and which pull requests it follows up. A line between merge code and other code moves with each change and is easy to miss.
- **A review comment or an approval as the gate.** Under one gh login every comment posts as the same account, so it proves nothing about who wrote it.
- **A repository config that removes paths.** A cloned repository could then turn the guard off.
