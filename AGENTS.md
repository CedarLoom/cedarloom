# AGENTS.md

## Commands

Commands run on the host. The dev container in `.devcontainer/` is an option for a contributor who wants the toolchain isolated: `devcontainer up --docker-path podman --workspace-folder .`, then `devcontainer exec --docker-path podman --workspace-folder . <command>`; git still runs on the host, since the container mounts the git metadata read-only.

The plugin and its packages (after `pnpm install` and `node .github/scripts/agent-files.mjs`, which writes the host files git leaves out): `node --import ./.github/scripts/plugin-test-env.mjs --test packages/*/test/*.test.mts plugins/cedarloom/test/*.test.mts`.

The CLI (after the same two): `node --import ./.github/scripts/plugin-test-env.mjs --test cli/test/*.test.mts`.

The changed-files check: `node .github/scripts/check.mjs --changed origin/main`. It runs the `static` steps that need no container, the TypeScript check, and the plugin, CLI and app tests where the change touches their area ([Checks](docs/development.md#checks)); without `--changed` it runs all of them. It needs the pnpm version `package.json` pins.

## Before you push

- Run `node .github/scripts/check.mjs --changed origin/main` after your last edit, right before every push. Never use `--no-verify`.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `node plugins/cedarloom/skills/workflow/scripts/wait-checks.mts <pr>`.
- main stays releasable. A red main is fixed before anything else merges.

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files or mocks), and runs at the single layer that owns the behavior.
- A test that starts a watcher or session process (they detach out of the test's process group) stops it in `t.after` with `stopAfter(t, <sandbox folder>)` or `killGroup(<job pid>)` from `packages/shared/test/leftovers.mts`; the test env fails a test file that leaves a node process from its sandbox running.
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. When you touch such a test, delete it instead of updating it.

## Every change considers

- Scope: CedarLoom ships the `cedarloom` plugin (`plugins/cedarloom/` and `packages/`, for five agents, each feature switched in `cedarloom.json`), the `cedarloom` CLI and the optional app (`app/`) at one version; the plugin and the CLI never require the app, and this repository holds no other product. The CLI (`cli/`) runs the installed plugin's scripts as child processes from its install folder; it and the app may import `packages/`, never `plugins/`.
- Clean slate, in code, hooks, schemas, file formats, docs and instruction text: a change that replaces or removes something removes the old form in the same pull request, with every reference to it. No shims, aliases, redirects, fallbacks to old paths, names, values or formats, deprecation, "renamed from" or "previously" notes, migration scripts or docs, version checks or feature flags for old behavior, commented-out code, or exports, files or config keys the change leaves unused. A change is breaking, and ships as `feat!` or `fix!`, only when a user's existing config, command, file format, documented interface or the state an installed version left on disk stops working until they change something; an internal refactor or rename, a new required check in this repository's CI and a rename of what no release shipped are not breaking. Its changelog line is not a migration note ([Releasing](docs/releasing.md)), and the release-please history in `plugins/cedarloom/CHANGELOG.md` is outside this rule. A review finding "old path kept" or "dead code left" ranks Important.
- JSON contract: the app's zod readers generate `cli/contract/` (`pnpm --dir app run contract`); the release derives `contract.json`, so leave it; a shape break of a document in `cli/contract/documents.json` ships as `feat!` ([rules](cli/README.md#json-contract)).
- The plugin: Linux and macOS, Windows untested. CI runs the plugin tests on Linux, on Node.js 26 and 22.18.0, and on macOS for a release; a ready PR changing `ci.yml` or two tests runs those two on macOS; other platform-specific code runs them on a Mac before the push ([Development](docs/development.md#workflows)).
- Footguns, read before changing that area: [git and child processes](docs/agents/git-and-processes.md), [the OpenCode host](docs/agents/opencode.md).

## Pointers

- [Development](docs/development.md): workflows and checks. [Releasing](docs/releasing.md).
