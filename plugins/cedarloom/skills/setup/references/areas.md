# Areas

Contents: [cedarloom](#cedarloom), [sandbox](#sandbox), [tracker](#tracker), [models](#models), [reviewBots](#reviewbots), [rules](#rules), [devcontainer](#devcontainer), [agents-md](#agents-md), [release](#release).

What each area of `assets/areas.json` compares in Read only and applies, by the answers. A config write is `cedarloom config set --scope <scope> <key> <value>` in the scope the round settled ([keys](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#keys)): user for every repository on this machine, project in the committed `cedarloom.json`, local in the user config's section of this repository. Setup never writes a secret or the `sandbox` key: the plan and the report name those as the user's steps. An owner setting ([guard](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/github.md#guard)) outside the project scope is the user's step too, as the guard refuses it, and so is any other user- or local-scope write unless `cedarloom config show --json` gives `passes.configEdits` true (at `autonomy.level` `"full"` by default): give the user these writes as one copy-paste block of `cedarloom config set` commands, the owner settings with them, in the plan and the report, and apply only the project-scope writes.

## cedarloom

`cedarloom setup` sets up CedarLoom itself: the keys the user config lacks (the model roles of the selected agents, the repository's `watch` entry) and the labels the repository lacks, then its warnings. It runs the plugin installed in Claude Code, Codex, Antigravity or Copilot CLI; without one, its error is the user's step. Read only runs `cedarloom setup --models --agents <selected> --plan <plan file> </dev/null`, `<selected>` the programs of the selected agents, comma-separated (`claude,agy`), `<plan file>` a new file in a temporary folder: without a terminal it prints its plan, saves it there and applies nothing. Applying it is the user's step: after your last config write run the Read only command again, show a changed plan, and end with `cedarloom setup --apply <plan file>`, the path in full, to run first, in this folder.

Read only also runs `node <skill folder>/scripts/advice.mts` in the repository root, with a shell timeout of 5 minutes. It changes nothing; its requests to the public Directory name the installed items listed there. Show its lines grouped by kind, `note` a finding with its evidence, `skip` what it could not read. The steps are the user's, never setup's:

- `loaded twice`: remove the skill folder, or turn the plugin off.
- `stale plugin record`: add a marketplace that is gone again; uninstall a plugin its marketplace does not list.
- `record bloat`: harmless; leave the records. A plain uninstall removes the user-scope install too.
- `no lock entry`: nothing updates this global skill: install it with the skills CLI, unless the user wrote it.
- `unused for 30 days`: remove it if the user does not miss it.
- `auto memory does not fully load`: shorten that `MEMORY.md`; Claude Code drops the lines past its limit.
- `Directory`: the [CedarLoom Directory](https://cedarloom.github.io/directory/)'s score and safety flags, `unrated` without a record. Before its next use, look at an item with a flag or another commit than the rated one.

## sandbox

- `none`: nothing more.
- `srt`: for Claude workers of the plain session provider in every watched repository, which then reach no container engine. `srt.container` yes: drop the `sandbox` answer and the answers it opened, and ask the sandbox question again.
- `podman` or `docker`: workers run in the repository's dev container image. `container.config` `existing` uses the configuration as it is and proposes only what `devcontainer.md` requires of it (core dumps off); `new` offers one by `devcontainer.md`.

[Sandbox](https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/sandbox.md) names the install and the credentials: `sandbox.github` picks the token or the GitHub App steps. The install, the engine, the credentials and then `cedarloom config set sandbox <answer>` are the user's steps, in that order: a worker start refuses until all are in place.

## tracker

`providers.issues` set to the answer. `tracker.trusted`: `trustedAuthors` with the logins named (`only you`: the user's login), on Linear their emails, on Jira Cloud their account IDs: `cedarloom doctor` names the ID of an email listed there. The tracker's environment variables and CLI install are the user's steps.

`jira.address`: in Read only, fetch `https://<host>/_edge/tenant_info`, `<host>` the answer's host name alone. Its `cloudId` completes the user's step `JIRA_URL=https://api.atlassian.com/ex/jira/<cloudId>`, the address an API token with scopes needs. No `cloudId`: ask for the address again. A user who keeps a token without scopes sets `JIRA_URL=https://<host>`.

## models

`default`: nothing. `custom`: `models.build` and `models.review` set to the grades picked.

## reviewBots

`reviewBots.logins` set to the logins named, as a JSON list; `none`: the empty list. `coderabbitai[bot]` alone: nothing, as it is the default.

## rules

- `user`: nothing; the CedarLoom and organization rules apply.
- `project`: the `## Repo rules` section of `AGENTS.md` by `agents-md.md`, item 3, also without the `agents-md` area.
- `local`: the user's step. Show the path `rules.file` names, in the folder `rules` of the CedarLoom config folder (else ask again), a new file's first line `# Local rules of <owner/repo>` and `cedarloom config set --scope local rules.extra <path>`; write neither.

## devcontainer

The `devcontainer` and `agents-md` areas ask it: `AGENTS.md` writes each command as it runs. `agents-md` alone in a repository without a dev container configuration settles `host`. Commands in `AGENTS.md` that already run through `devcontainer exec`, or an agent already running in the container, answer the question. The watcher, the `cedarloom` command and the app run on the host in every answer.
- `host`: no container.
- `container`: the agent and the project commands run in the dev container.
- `host-agent`: the agent on the host, project commands in the dev container.

For Antigravity, follow the Antigravity rules of `devcontainer.md`. With the `devcontainer` area, `container` and `host-agent` offer the dev container by `devcontainer.md`; `devcontainer.offer` no: use `host`. Without the `agents-md` area, the report names `/setup agents-md` where the Commands of `AGENTS.md` need the `devcontainer exec` prefix.

## agents-md

First the stack: identify languages, frameworks, and infrastructure tools from build files, dependency manifests, config files, and file extensions. Count only technologies the repository contains code or config for (not ones its docs merely mention), and skip a language with fewer than about 10 files unless it is the main one. Show the list; the user confirms or edits it.

Then follow `agents-md.md`, with the project lines of `project.md` and the issue template `work.md`: the offer of `AGENTS.md` and, with Claude Code, `CLAUDE.md`, the deploy on merge question, the issue template and the skill on how to run the app. Its commands run where the `devcontainer` answer says.

## release

Where the repository releases (tags, GitHub Releases, npm packages, Pages from a release), the stack as in [agents-md](#agents-md), then `release.md`.
