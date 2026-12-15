# AGENTS.md

## Commands

Node.js 26, pnpm 12 and uv. Install with `pnpm install --frozen-lockfile --ignore-scripts`.

- `pnpm run check`: every gate ([scripts/check.sh](scripts/check.sh)), the one to run before a pull request is opened or marked ready. Its `packed` step: [Build, CI and releases](docs/agents/build-and-ci.md).
- `pnpm run check:changed`: the fast checks of [lefthook.yml](lefthook.yml) on the files changed against `origin/main`. It fails when `origin/main` or the merge base is missing: run `git fetch origin main` (with `--unshallow` in a shallow clone) and repeat.
- Single gates, each as `pnpm run <name>`: `typecheck`, `lint`, `format:check` (`format` writes), `test`, `knip`, `jscpd`, `licenses`. Keep `run`: `pnpm licenses` alone is pnpm's built-in command.
- [packages/app/openapi.json](packages/app/openapi.json) is generated from the server's routes: after changing a route or its schemas, run `pnpm run api`, which writes it and then the UI's client types ([packages/ui/src/openapi.d.ts](packages/ui/src/openapi.d.ts)), and commit the results; `pnpm run check` fails while either is stale.
- Before you change an area, read its guide:
  - [Build, CI and releases](docs/agents/build-and-ci.md): the packed check, the build, CI, the dev container and releases.
  - [UI tests and screenshots](docs/agents/ui-tests.md): the Playwright tests, screenshot baselines, showcase images and the site's app pages.
  - [Messages](docs/agents/messages.md): message catalogs in English and German and how to compile them.
  - [Layers](docs/agents/layers.md): how typecheck and Oxlint keep the layers below.
  - [Coverage, gates and licenses](docs/agents/gates.md): coverage floors, dependency and license gates, REUSE.

## Before you push

- Run `pnpm run check:changed` after your last edit, before you report work or push. On the files changed against `origin/main` it runs the format, lint and characters checks and the tests related to them, and it runs `typecheck` in full ([lefthook.yml](lefthook.yml)). It skips untracked files: `git add` new files first. Never use `--no-verify`.
- Run `pnpm run check` after your last edit, before you open a pull request or mark it ready for review. Later pushes to an open pull request need only `check:changed`: CI runs `pnpm run check` on each.
- Git hooks are opt-in: `pnpm exec lefthook install`, once per clone, runs the same checks before a commit (on the staged files) and before a push (on the pushed files). Do not install them unless asked: `check:changed` covers them.
- Pull request titles follow Conventional Commits, with no em dash or emoji: CI's `title` job refuses them.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `gh pr checks --watch --interval 30`.
- main stays releasable. A red main is fixed before anything else merges.

## Code

- Make the smallest change that does the whole task, including the callers, tests, fixtures, configuration and docs it breaks or changes. Add nothing speculative: no option, flag, layer, shim or "for later" code; name what you left out in one line of the report.
- Reuse in this order: code the repository has (extend it, never a parallel version; abstract at the second caller, not the first), the standard library or platform, an installed dependency, a maintained package (recent releases, a license the project allows, a size that fits; name it and why in the pull request), own code. A few own lines beat a new dependency.
- Validate where data enters (user input, files, the network, another process) and where a wrong value loses data or breaks security. Inside, trust the types, the framework and your own code: no guard or fallback for a case that cannot happen. An error you cannot handle propagates; never swallow it or hide it behind a default.
- One job per function, module and file, named after it; never `utils`, `helpers`, `common`, `misc` or `shared`. A unit that wants such a name has two jobs: split it.
- Keep the layers below: imports point down, never up. Code that gets a test takes the time, randomness and I/O it uses as parameters.
- Typed findings, refusals and API errors carry a code and parameters, never text; their messages live in the message catalogs. After editing a catalog, run its package's `messages` script and commit the generated files; `pnpm run check` fails while they are stale ([Messages](docs/agents/messages.md)).
- A new or changed message lands in both catalogs of its package: `en.po` and its German translation in `de.po`, with the same id and the same arguments. The compile fails on an id or argument that one catalog has and the other lacks. `cedarloom-app` speaks German when the first set of `LC_ALL`, `LC_MESSAGES` and `LANG` names it, the UI when `navigator.languages` names German before English; otherwise both speak English.
- Remove what your change made unused. Leave other code, comments and formatting as they are; name unrelated dead code in the report.
- Comments only where the code cannot say it: one line, the why, not the how.

### Layers

| Package              | Layer                  | Holds                                                                                                                          | May import                      |
| -------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `packages/core`      | logic: no Node, no DOM | schemas of the app's data, canonical JSON, plan hashes, codes                                                                  | nothing of the workspace; `zod` |
| `packages/use-cases` | Node                   | one function per use case, and its adapters: store, file apply                                                                 | `core`                          |
| `packages/app`       | Node                   | the `cedarloom-app` command: the local HTTP server on `127.0.0.1`, its session security, the OpenAPI document and the built UI | `core`, `use-cases`             |
| `packages/ui`        | DOM                    | the web UI; it reaches the app's server over HTTP only                                                                         | `core`                          |

Each package's `tsconfig.json` and the Oxlint rules refuse an API or import its layer does not allow ([Layers](docs/agents/layers.md)).

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files or mocks), and runs at the single layer that owns the behavior.
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. When you touch such a test, delete it instead of updating it.
- Coverage has floors, fixed at 80 percent, which `pnpm run test` and the check step `changed-coverage` enforce ([Coverage, gates and licenses](docs/agents/gates.md)).
- A test written only to reach a floor breaks the rules above: it does not fail when a change is reverted.

## Public content

The repository is public, so everything written into it is public text: commits, branch names, pull request titles and bodies, `REUSE.toml` comments, this file, code comments, UI and CLI text.

- No reference to a private planning or tracking place: no repository slug, URL, issue number, decision ids, board names or line references into private docs.
- No decision or approval wording ("owner decision", "approved", decision dates) and no local paths.
- Docs, comments and messages state what holds, in a neutral tone.
- Public repositories may be named; private ones may not.
