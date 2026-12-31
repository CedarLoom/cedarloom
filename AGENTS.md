# AGENTS.md

## Commands

Commands run on the host, from the root.

- `pnpm install`, then `node .github/scripts/agent-files.mjs`: setup. The second writes the host files git leaves out, which the tests need.
- `node .github/scripts/check.mjs --changed origin/main`: the static checks and the changed test files; CI runs the suites. Without `--changed` it runs all its groups. Neither checks the site's types, tests or build: CI's job `site` does, and the check names it ([Checks](docs/development.md#checks)). It needs the pnpm version `package.json` pins.
- `node --import ./.github/scripts/plugin-test-env.mjs --test <files>`: single tests of `packages/*/test/`, `extensions/*/test/`, `plugins/cedarloom/test/` or `cli/test/`. Never leave out the import: it keeps tests away from your own config, repository and containers.
- `pnpm --dir app run e2e:failed e2e/<name>.spec.ts:<line>...`: the failed browser tests of a red CI, in Chromium, after `pnpm install` ([UI tests](app/docs/agents/ui-tests.md#failed-tests-of-a-red-ci)). Every other suite stays with CI.
- To isolate the toolchain: `devcontainer up --docker-path podman --workspace-folder .`, then `devcontainer exec --docker-path podman --workspace-folder . <command>`. Git stays on the host.

## Before you push

- Run the changed-files check after your last edit, right before every push. Never use `--no-verify`.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `node plugins/cedarloom/skills/workflow/scripts/wait-checks.mts <pr>`.
- Fix a red `main` before anything else merges.

## Handbook

This repository follows the [LandinHaus handbook](https://github.com/LandinHaus/handbook). Exceptions:

- Tests of the plugin and the CLI run on `node:test`, not Vitest.
- Oxlint's complexity limits are off for `packages/`, the plugin, the CLI and `.github/scripts/`; the app keeps them.
- `base-change.yml` runs `ci.yml` on `edited`, for a change of base branch.

## Tests

- Do not add tests by default, and never to raise coverage. Add one only when a silent failure would be costly, nothing else catches it, it fails with the change reverted, its expected values are hardcoded, and it runs at the layer that owns the behavior ([Testing](https://github.com/LandinHaus/handbook/blob/main/docs/testing.md#when-to-add-a-test)).
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. Delete such a test when you touch it.

## Every change considers

- Scope: one version ships the plugin (`plugins/cedarloom/` and `packages/`, for five agents), the CLI (`cli/`) and the optional app (`app/`). The plugin and the CLI never require the app. The CLI and the app import `packages/`, never `plugins/`: the CLI runs the installed plugin's scripts as child processes.
- Clean slate, in code, schemas, file formats, docs and instruction text: remove the old form in the same pull request, with every reference to it. No shims, aliases, redirects, fallbacks, deprecation or "renamed from" notes, migrations, version checks, flags for old behavior or commented-out code. Two exceptions: `cedarloom config migrate` (`cli/src/config-migrate.mts`) rewrites a user's config of an earlier form, and `cedarloom update` runs it after asking; from 1.0 on, the new version reads or carries over the state a published version left on disk. A review finding "old path kept" or "dead code left" ranks Important.
- Breaking (`feat!`, `fix!`) means only this: a user's existing config, command, file format, documented interface or the state an installed version left on disk stops working until they change something. An internal refactor or rename, a new required check in this repository's CI and a rename of what no release shipped are not breaking.
- JSON contract: never edit `cli/contract/contract.json`, the release derives it. A shape break of a document in `cli/contract/documents.json` ships as `feat!` ([rules](cli/README.md#json-contract)).
- Platforms: Linux and macOS, Windows untested. Run the tests of platform-specific code on a Mac before the push: only the release pull request's CI runs there, and it alone runs Firefox and the CLI on Windows. Node.js 22 and the app on Windows run there and weekly.
- Read before you change that area: [git and child processes](docs/agents/git-and-processes.md), [the OpenCode host](docs/agents/opencode.md), [releases](docs/releasing.md).

## Public content

Everything here is public: commits, branches, pull requests, `REUSE.toml`, docs, comments, UI and CLI text.

- Name no private repository, and nothing of private planning: no URL, issue number, decision id, board name or document.
- No decision or approval wording ("owner decision", "approved", decision dates) and no local paths. State what holds, in a neutral tone.
