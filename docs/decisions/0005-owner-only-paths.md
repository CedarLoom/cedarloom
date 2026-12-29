# 0005: Owner-only paths, the watcher's merge gate among them

## Context

Where your level of autonomy lets it, the watcher merges pull requests on its own. You, the watcher and every worker post under the same gh login, so a review comment or an approval cannot gate a merge ([Trust boundaries](../architecture.md#trust-boundaries)).

Some files run code in CI with its secrets or on your machine, or decide what a merge needs and who may merge. Part of the watcher's own code decides what merges, whose text counts and which work a trusted issue starts. A worker that changes it could change the rules that judge its own pull request.

## Decision

- The watcher never merges a pull request that changes, adds, removes or renames a file under an owner-only path, unless the row of the path's kind passes it. It labels the pull request `cl:needs-human`, and you merge it.
- The built-in list is `OWNER_KINDS` in `packages/contracts/src/owner-paths.mts`, the one place that holds it, in six kinds: workflows and CI (`ciPaths`), hooks and host-run config (`hookPaths`), a merge gate or guard (`gatePaths`), trust and config (`trustPaths`), the providers that decide trust (`providerPaths`) and the supply chain (`supplyChainPaths`). It names files any repository may hold, so `gatePaths` and `providerPaths` have no built-in entry. CedarLoom's own files are in the `block` lists of this repository's `cedarloom.json`, each under its kind; the watcher holds them there as it holds built-in ones, and no `allow` list frees them. The watcher's policy (`packages/config/src/policy.mts`) and the config schema read it, and so do the docs and tests. The name and character rules in `merge-checks.mts` come with it ([Sensitive paths](../watcher/follow-ups.md#sensitive-paths)).
- Each kind has a row in `autonomy.actions` and an `ownerPaths` entry with an `allow` and a `block` list. The row is `ask` (the default, at every built-in level, `full` included), `notify` (the watcher merges once green and comments the paths after the merge) or `allow`. `allow` takes built-in entries out of the kind, `block` adds paths to it, and a path in both stays held. Only the owner sets a row or an `allow` list: the guard refuses a session's change of `autonomy` and `ownerPaths`, and a project `cedarloom.json` may only tighten a row and add to `block`. `sensitivePaths` adds to the list at every config layer and removes nothing.
- Paths no command could quote, the guard's own refusals and the files that define the checks of the watcher's red-default-branch fix stay yours whatever the rows say.
- This repository's `providerPaths` list names the files that decide trust: `packages/providers/src/call.mts`, which the guard reads to tell writes, `packages/contracts/src/model.mts` and `registry.mts`, which decide where API keys go, and the tracker provider's contract (the issue contract too) and its repository hosts, which run the merge. The other providers merge on green.
- The watcher's merge gate, trust and guard files are in this repository's lists: the sensitive paths, the green checks, the merge, the config loader, whose text and review threads count, the ready issues' trust, the ready check of their text and the guard with what switches it on. The rest of the watcher, such as the start order, metrics or alerts, merges on green.
- Text agents only read, such as `AGENTS.md`, `CLAUDE.md` and `docs/agents`, is no owner-only path: a change to it merges on green like product code. A `.claude` folder stays in the list as a whole: skill and subagent front matter there can run commands.

## Consequences

- By default a pull request that changes a gate, trust, guard, CI or hook file waits for you, a small fix too. Other watcher changes merge on green.
- Any change to the watcher reaches a running watcher only through a release pull request you merge.
- With a kind's row at `notify` or `allow`, a pull request of that kind merges on green. `ciPaths` is the sharpest: a worker's pull request that changes a workflow holding a publish token merges without you, so set it only where that is acceptable. A kind you leave at `ask` stays as strict as before for its own files, though a pull request that passes one kind can change the list itself, which reaches a running watcher only through a release you merge.
- A cloned repository cannot weaken the list: its project config only adds to `block` and tightens rows.
- This repository's lists name each file, in the watcher's folder or outside it, that makes the merge decision, decides whose text reaches a worker on a ready issue or a pull request thread, checks a ready issue's text, or decides whether the guard's hooks are on and trusted (the guard, its config and manifests; the agent providers that refuse a worker without them are not on them). The repository provider's contract and hosts are on them: they run the merge and read the checks, reviews and threads the merge decision uses. So are the whole of `packages/config`, `packages/flow` and `packages/guard`, and by file the provider registry that decides what runs, the guard module of each `packages/tracker-<forge>`, the git program and the module that finds the plugin's folder. The `package.json` of each package that holds such a file is on them too, since its `exports` decide which file an import loads. The built-in list itself, `packages/contracts/src/owner-paths.mts`, is in the guard and gate kind, and `cedarloom.json`, which holds this repository's lists, is a built-in entry of the trust kind. A new such file joins its kind in the same pull request. The backlog run's trust filter, `backlog.mts` of the skills plugin, is in the trust kind.
- The helpers those files import, such as `order.mts` or `alerts.mts`, run in the same process, and any module the watcher loads could change the gate at run time. For those, the release pull request you merge is the gate.

## Rejected options

- **The watcher merges its merge gate once CI is green, with no setting to say otherwise.** A worker could change the checks that judge its own pull request. The built-in answer stays `ask`: the owner alone opts a kind out, in the user config.
- **One row for the whole list.** A single switch could not pass workflows and keep the guard, so each kind has its own.
- **The watcher's whole folder is owner-only.** Every watcher fix would wait for you, though most of the folder (the start order, metrics, alerts) decides no merge. Each release you merge still carries those changes, and that release is their gate.
- **The whole of the provider packages is owner-only.** The owner narrowed it to the files above: the agent, accounts, issue, sandbox, session and notify providers merge on green, and the release you merge is their gate.
- **A review comment or an approval as the gate.** Under one gh login every comment posts as the same account, so it proves nothing about who wrote it.
- **A repository config that removes paths.** A cloned repository could then turn the guard off.
