# AGENTS.md

## Commands

Every command runs in the dev container: start it with `devcontainer up --docker-path podman --workspace-folder .`, then run `devcontainer exec --docker-path podman --workspace-folder . <command>`, compound commands as `... sh -lc '<commands>'`. Git (fetch, commit, push), gh and the image-based checks run on the host: the container mounts the git metadata read-only.

The plugins (in `plugins/*/`, Node.js alone, no install), in `sh -lc`: `for dir in plugins/*/test; do node --import ./.github/scripts/plugin-test-env.mjs --test "$dir"/*.test.mjs || exit 1; done`.

The changed-files check:
- `plugins/`: TypeScript check, then the plugin tests above.
- Any file: the `checks-core` steps that cover it, and the site build for the files in the `paths` list of the `pull_request` trigger of `pages.yml` ([Local checks](docs/development.md#local-checks)).

## Before you push

- Run the changed-files check after your last edit, right before every push. Never use `--no-verify`.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `gh pr checks --watch --interval 30`.
- main stays releasable. A red main is fixed before anything else merges.

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files or mocks), and runs at the single layer that owns the behavior.
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. When you touch such a test, delete it instead of updating it.
- There are no coverage thresholds.

## Every change considers

- Scope: CedarLoom ships only plugins for Claude Code and Codex (cl-workflow, cl-repo, cl-orchestration and cl-skills, plus the Claude Code bundle cedarloom) and never requires an app of its own; this repository holds no other product. A script, workflow or doc that needs a plugin's files names that plugin's folder or `plugins/*/`; prefer either to a new hard-coded `plugins/cedarloom` path, since that folder holds only the bundle's manifest, changelog and license.
- Clean slate, in code, hooks, schemas, file formats, docs and instruction text: a change that replaces or removes something removes the old form in the same pull request, with every reference to it. No shims, aliases, redirects, fallbacks to old paths, names, values or formats, deprecation, "renamed from" or "previously" notes, migration scripts or docs, version checks or feature flags for old behavior, commented-out code, or exports, files or config keys the change leaves unused. A breaking change ships as `feat!` or `fix!`; its changelog line is not a migration note ([Releasing](docs/releasing.md)), and the release-please history in `plugins/*/CHANGELOG.md` is outside this rule. A review finding "old path kept" or "dead code left" ranks Important.
- The plugins: Linux and macOS (the plugin tests run on both, on Node.js 22; when macOS runs: [Development](docs/development.md#workflows)), Windows untested.
- Footguns, read before changing that area: [git and child processes](docs/agents/git-and-processes.md).

## Pointers

- [docs/agents/](docs/agents/): [domain docs](docs/agents/domain.md).
- [Development](docs/development.md): workflows and checks. [Releasing](docs/releasing.md).
