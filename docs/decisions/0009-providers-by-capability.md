# 0009: Providers by capability

## Context

CedarLoom works with several interchangeable integrations. Workers run in Claude Code, Codex or Antigravity. A tool hosts each worker's session: headless, a terminal window or Orca. A worker may start its dev container through a shared image. Issues and pull requests live on GitHub.

Each integration does one kind of work that another could do instead. When each kind has its own name and its own layout, a reader cannot tell which code is core and which is one integration among several.

## Decision

The core keeps the registry, the configuration and the lifecycle. The watcher is the orchestrator: it decides what runs, when, and what happens to the result. Each interchangeable integration is a provider of one capability:

- **agent**: the CLI a worker runs, such as Claude Code or Codex.
- **session**: the tool that hosts a worker's session. A session provider starts, watches, stops, continues and cleans up one worker session.
- **sandbox**: what a worker runs inside: nothing more (`none`) or the pinned srt (`srt`) for a plain session worker's agent CLI.
- **issues**: the work queue and its labels. GitHub is the only implementation.
- **repository**: branches, pull requests, checks and merges. GitHub is the only implementation.
- **notify**: where a notification goes beyond the watcher's log: the desktop (`desktop`), an ntfy topic (`ntfy`) and a command of the user config (`command`).
- **model**: the route an open-weight model runs on: a hosted API, such as OpenRouter or a maker's, or an OpenAI-compatible endpoint of the user's own.

Each capability follows the same layout and rules:

- **Layout.** A capability's providers live in `packages/providers/src/<capability>/`, one file per implementation, and `packages/contracts/src/<capability>.mts` states the contract in code once the core calls the providers in-process. Repositories and issues share the contract `tracker.mts`: GitHub's `repository.mts` and `issues.mts` are in `packages/providers/src/tracker/github/`, and each other forge has its package, `packages/tracker-<forge>/`. The Orca session provider is `packages/session-orca/`. Each file is `.mts` with no dependencies: it needs nothing beyond Node.js ([0003](0003-typescript-without-a-build.md)).
- **Registry.** The core lists the built-in providers of a capability and maps a configured name to its file. For sessions, that is `PROVIDERS` in [packages/contracts/src/session.mts](../../packages/contracts/src/session.mts); for sandboxes, `SANDBOXES` in [packages/contracts/src/sandbox.mts](../../packages/contracts/src/sandbox.mts); for repositories and issues, `REPOSITORY_PROVIDERS` and `ISSUE_PROVIDERS` in the tracker contract, and `hosted` in [packages/providers/src/registry.mts](../../packages/providers/src/registry.mts), which makes a repository's repository and issue providers by the names its config gives. The watcher and its plan issues take each repository's providers from `hosted` and call no provider file directly.
- **Watcher access.** The watcher reaches a capability through its contract, its `run.mts` (the capability's command) and its `registry.mts`, which holds what the watcher calls of the implementations in its own process: for sessions, each provider's worker host and the worker tools all providers' jobs share.
- **Configuration.** The user config names a provider by the capability's name, such as `session`. A name picks a built-in provider; `<extension id>/<provider>` picks a session provider declared by an approved extension, and the user config's `notify.providers` names notify providers of approved extensions ([0011](0011-extensions.md)); `packages/providers/src/<capability>/extension.schema.json` holds each such capability's schemas.
- **Lifecycle.** The core starts, watches, stops and cleans up through the contract only. A provider keeps its own state in `<state>/cedarloom/<capability>/<provider>/`.

The session contract is the page [Session providers](../providers/session.md). The repository contract is `packages/contracts/src/tracker.mts`; its GitHub provider, `github/repository.mts`, runs gh and keeps the watcher's GitHub API budget. Each read the watcher makes is a typed operation of the contract with a result no host names, such as a commit's checks, the default branch with its files, or a digest of pull requests for the change probe; the watcher sends no query of its own. A repository is a path the provider parses from an origin URL; the provider builds every web link (issue, pull request, commit, checks, alert) and parses the links it returns, so no other code names its host. The issues contract is the same file; its GitHub provider, `github/issues.mts`, runs gh on the repository provider's runners and budget. `REPOSITORY_PROVIDERS` and `ISSUE_PROVIDERS` in that contract list each provider for the registry with two marks: `experimental`, untested against a live account, and `guarded`, the guard refuses its owner steps; the watcher starts no worker on a provider that is not guarded. The user and local config's `providers` key picks them per repository ([Config](../watcher/config.md#keys)). The agent providers sit in `packages/hosts/src/agent/`, one file and one notes file per agent CLI. The sandbox contract is `packages/contracts/src/sandbox.mts`, with `none.mts` and `srt.mts`. Beside them, `proxy.mts` serves the open network of `srt.mts`, and the shared dev container image script is no provider of that contract. The notify contract is `packages/contracts/src/notify.mts`, with `desktop.mts`, `ntfy.mts` and `command.mts`; no config names one, so `NOTIFIERS` lists all three and each sends where it is set up; the watcher also sends each notification to the extension notify providers of `notify.providers` (`packages/extensions/src/notify.mts`). `url.mts` beside them reads the user config's notify values and requests a notify URL for `ntfy` and the watcher's heartbeat. The model contract is `packages/contracts/src/model.mts`: `MODEL_PROVIDERS` lists one file per route in the order a pick tries them, and no config names one, so each serves where its key or endpoint is set ([Model providers](../providers/models.md)). The batch contract is `packages/contracts/src/batch.mts`, with `colab.mts` (experimental): a judge candidate names it by its model's first part, as `colab/<repo id>`. `packages/providers/src/model/colab.mts` (experimental) serves an open model from one Colab GPU session to a local OpenCode worker as `colab/<repo id>`.

## Consequences

- A new integration is a new file in its capability's folder, or a package beside it for a forge. It joins the registry and keeps the contract; no other part of the core changes.
- One word, provider, names every interchangeable integration in code, config, docs and state folders.
- A provider keeps to its contract's surface, even where its tool offers more.
- A capability with a single implementation still gets its folder, so a second one needs no move.

## Rejected options

- **One name per capability.** Separate words for each kind of integration hide that they follow one pattern.
- **Providers that orchestrate.** A tool that decides what runs next would split that decision between it and the watcher.
- **One folder for all integrations.** A flat folder mixes capabilities whose contracts differ.
- **Providers as packages with dependencies.** A provider would need an install step, against [0003](0003-typescript-without-a-build.md).
