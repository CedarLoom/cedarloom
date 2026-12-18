# AGENTS.md

## Commands

Commands run on the host. The dev container in `.devcontainer/` is an option for a contributor who wants the toolchain isolated: `devcontainer up --docker-path podman --workspace-folder .`, then `devcontainer exec --docker-path podman --workspace-folder . <command>`; git still runs on the host, since the container mounts the git metadata read-only.

The plugin (in `plugins/cedarloom/`, Node.js alone, no install): `node --import ./.github/scripts/plugin-test-env.mjs --test plugins/cedarloom/test/*.test.mjs`.

The CLI (in `cli/`): `node --import ./.github/scripts/plugin-test-env.mjs --test cli/test/*.test.mjs`.

The changed-files check: `node .github/scripts/check.mjs --changed origin/main`. It runs the `checks-core` steps that need no container, the TypeScript check, and the plugin, CLI and app tests where the change touches their area ([Checks](docs/development.md#checks)); without `--changed` it runs all of them. It needs the pnpm version `package.json` pins.

## Before you push

- Run `node .github/scripts/check.mjs --changed origin/main` after your last edit, right before every push. Never use `--no-verify`.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `node plugins/cedarloom/skills/workflow/scripts/wait-checks.mts <pr>`.
- main stays releasable. A red main is fixed before anything else merges.

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files or mocks), and runs at the single layer that owns the behavior.
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. When you touch such a test, delete it instead of updating it.

## Every change considers

- Scope: CedarLoom ships the `cedarloom` plugin (`plugins/cedarloom/`, for Claude Code, Codex, Antigravity and OpenCode, each feature switched in `cedarloom.json`), the `cedarloom` CLI and the optional app (`app/`) at one version; the plugin and the CLI never require the app, and this repository holds no other product. The CLI (`cli/`) runs the installed plugin's scripts as child processes from its install folder; neither it nor the app imports plugin code.
- Clean slate, in code, hooks, schemas, file formats, docs and instruction text: a change that replaces or removes something removes the old form in the same pull request, with every reference to it. No shims, aliases, redirects, fallbacks to old paths, names, values or formats, deprecation, "renamed from" or "previously" notes, migration scripts or docs, version checks or feature flags for old behavior, commented-out code, or exports, files or config keys the change leaves unused. A change is breaking, and ships as `feat!` or `fix!`, only when a user's existing config, command, file format, documented interface or the state an installed version left on disk stops working until they change something; an internal refactor or rename, a new required check in this repository's CI and a rename of what no release shipped are not breaking. Its changelog line is not a migration note ([Releasing](docs/releasing.md)), and the release-please history in `plugins/cedarloom/CHANGELOG.md` is outside this rule. A review finding "old path kept" or "dead code left" ranks Important.
- JSON contract: the app's zod readers generate `cli/contract/` (`pnpm --dir app run contract`); the release derives `contract.json`, so leave it; a `--json` shape break ships as `feat!` ([rules](cli/README.md#json-contract)).
- The plugin: Linux and macOS, Windows untested. CI runs the plugin tests on Linux only, on Node.js 26 and 22.18.0; a change to platform-specific code runs them on a Mac before the push ([Development](docs/development.md#workflows)).
- Footguns, read before changing that area: [git and child processes](docs/agents/git-and-processes.md), [the OpenCode host](docs/agents/opencode.md).

## Pointers

- [Development](docs/development.md): workflows and checks. [Releasing](docs/releasing.md).

## CI deviations

- CI runs its own pull request checks (`checks.yml`, `pr-title.yml`) instead of calling the shared `gates.yml` of LandinHaus/workflows, as the CI checklist in LandinHaus/workflows [`docs/ci-conventions.md`](https://github.com/LandinHaus/workflows/blob/main/docs/ci-conventions.md) asks. [CedarLoom/.github#49](https://github.com/CedarLoom/.github/issues/49) moves them to `gates.yml` after the docs pass.
