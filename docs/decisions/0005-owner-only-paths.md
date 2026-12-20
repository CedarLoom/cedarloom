# 0005: Owner-only paths, the watcher's merge gate among them

## Context

Where `merge` is on, the watcher merges pull requests on its own. You, the watcher and every worker post under the same gh login, so a review comment or an approval cannot gate a merge ([Trust boundaries](../architecture.md#trust-boundaries)).

Some files run code in CI with its secrets or on your machine, or decide what a merge needs and who may merge. Part of the watcher's own code decides what merges, whose text counts and which work a trusted issue starts. A worker that changes it could change the rules that judge its own pull request.

## Decision

- The watcher never merges a pull request that changes, adds, removes or renames a file under an owner-only path. It labels the pull request `cl:needs-human`, and you merge it.
- The built-in list is `OWNER_ONLY` and `OWNER_ONLY_NAMES` in the watcher's `policy.mts`, plus the name and character rules in `merge-checks.mts` ([Sensitive paths](../watcher/follow-ups.md#sensitive-paths)). `sensitivePaths` adds to it at every config layer and removes nothing.
- The watcher's merge gate, trust and guard files are owner-only: the sensitive paths, the green checks, the merge, the config loader, whose text and review threads count, the ready issues' trust, the ready check of their text and the guard with what switches it on. The rest of the watcher, such as the start order, metrics or alerts, merges on green.
- Text agents only read, such as `AGENTS.md`, `CLAUDE.md` and `docs/agents`, is no owner-only path: a change to it merges on green like product code. A `.claude` folder stays owner-only as a whole: skill and subagent front matter there can run commands.

## Consequences

- A pull request that changes a gate, trust or guard file waits for you, a small fix too. Other watcher changes merge on green.
- Any change to the watcher reaches a running watcher only through a release pull request you merge.
- No config layer can shrink the list, so a cloned repository cannot weaken it.
- The list names each file, in the watcher's folder or outside it, that makes the merge decision, decides whose text reaches a worker on a ready issue or a pull request thread, checks a ready issue's text, or decides whether the guard's hooks are on and trusted (the guard, its config and manifests, the agent providers in `providers/agent/`). The repository provider in `providers/repository/` is on it: it runs the merge and reads the checks, reviews and threads the merge decision uses. The issue provider in `providers/issues/` is on it too: through it the watcher reads the labels, events and comments whose authors it checks. The whole `core/` folder is on it: the config loader, the provider registry that decides what runs, and the git program. The sandbox providers in `providers/sandbox/` and the session providers in `providers/session/` are on it: the plain provider applies the sandbox, so a worker's pull request must not loosen its own. A new such file joins the list in the same pull request. The backlog run's trust filter lives in `@cedarloom/skills` (gated by `CedarLoom/skills`'s release and pinned in `plugins/cedarloom/core/skills-version.json`) alongside the `builtin/backlog` template that runs it, so the release pull request is its gate. The whole `providers/` folder is on it, including `call.mts`, which the guard reads to tell writes, `model/`, which decides where API keys go, and `batch/`.
- The helpers those files import, such as `order.mts` or `alerts.mts`, run in the same process, and any module the watcher loads could change the gate at run time. For those, the release pull request you merge is the gate.

## Rejected options

- **The watcher merges its merge gate once CI is green.** A worker could change the checks that judge its own pull request. That would weaken a trust boundary.
- **The watcher's whole folder is owner-only.** Every watcher fix would wait for you, though most of the folder (the start order, metrics, alerts) decides no merge. Each release you merge still carries those changes, and that release is their gate.
- **A review comment or an approval as the gate.** Under one gh login every comment posts as the same account, so it proves nothing about who wrote it.
- **A repository config that removes paths.** A cloned repository could then turn the guard off.
