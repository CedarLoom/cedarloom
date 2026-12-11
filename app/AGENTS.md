# AGENTS.md

## Commands

Node.js 26, pnpm 12 and uv. Install with `pnpm install --frozen-lockfile --ignore-scripts`.

- `pnpm run check`: every gate ([scripts/check.sh](scripts/check.sh)), the one to run before a pull request is opened or marked ready. Its step `packed` ([scripts/packed.sh](scripts/packed.sh)) builds `ui`, then `app` into its `dist` folder with Vite, which inlines `core` and `use-cases` (with the UI in `dist/ui` and the fonts' `OFL.txt`), packs it, installs the tarball in an empty folder (the third-party dependencies come from the npm registry) and runs `cedarloom-app --version` from there. It checks that the packed `package.json` holds no `workspace:` or `catalog:` version and names no workspace package as a dependency, and that the package holds `LICENSE`. Its step `changed-coverage` needs `origin/main`, like `check:changed`.
- `pnpm run check:changed`: the fast checks of [lefthook.yml](lefthook.yml) on the files changed against `origin/main`. It fails when `origin/main` or the merge base is missing: run `git fetch origin main` (with `--unshallow` in a shallow clone) and repeat.
- `pnpm run build` builds every package of `packages/`, `ui` before `app`: the `app` build copies `packages/ui/dist` into `packages/app/dist/ui`, the folder its server serves `/` and `/assets/*` from, and leaves `dist/ui` absent when `packages/ui/dist` does not exist.
- Single gates, each as `pnpm run <name>`: `typecheck`, `lint`, `format:check` (`format` writes), `test`, `knip`, `jscpd`, `licenses`. Keep `run`: `pnpm licenses` alone is pnpm's built-in command.
- The Python-packaged gate tools (typos, reuse, actionlint, zizmor) run through `uvx` with the versions of [tools/requirements.txt](tools/requirements.txt). In CI the shared gates run actionlint, typos and zizmor (with its online audits) at their own versions as well.
- [packages/app/openapi.json](packages/app/openapi.json) is generated from the server's routes: after changing a route or its schemas, run `pnpm --filter @cedarloom/app run openapi`, then `pnpm --filter @cedarloom/ui run client` for the UI's client types ([packages/ui/src/openapi.d.ts](packages/ui/src/openapi.d.ts)), and commit the results; `pnpm run check` fails while either is stale.
- `pnpm --filter @cedarloom/ui run e2e` runs the UI's Playwright tests ([packages/ui/e2e](packages/ui/e2e)) in Chromium and Firefox, each view checked with axe, against a `cedarloom-app` it starts: run `pnpm run build` before it and install the browsers once with `pnpm --filter @cedarloom/ui exec playwright install chromium firefox`. The screenshot tests compare only in CI, against the baselines in `packages/ui/e2e/views.spec.ts-snapshots`, which are renders of the e2e job's runner: a missing or changed screenshot fails that job, and its artifact `e2e-screenshots` holds the new images to commit.
- [site/](site) is the GitHub Pages site, the Docusaurus package `cedarloom-app-site` of the workspace: `pnpm run typecheck` and `pnpm run test` cover it, and `pnpm --filter cedarloom-app-site run build` builds it (`run serve` shows the build, `run start` serves it while you edit). The navbar's star and fork counts are read once per build ([site/scripts/repo-facts.mts](site/scripts/repo-facts.mts)); without GitHub the build shows the link without them. The base URL is `/app/`. [pages.yml](.github/workflows/pages.yml) builds it on pull requests that change `site/`, `brand/`, the workspace's dependencies or the setup action [.github/actions/setup](.github/actions/setup) and deploys it from `main` to GitHub Pages, which serves it only with the Pages source set to GitHub Actions.
- CI ([.github/workflows](.github/workflows)) runs `pnpm run check` on Linux, then Schemathesis ([packages/app/scripts/schemathesis.ts](packages/app/scripts/schemathesis.ts), from [tools/schemathesis-requirements.txt](tools/schemathesis-requirements.txt)) against a running `cedarloom-app` and `openapi.json` (its [hooks](packages/app/scripts/schemathesis_hooks.py) give each well-formed undo case a freshly recorded run), and the UI's e2e tests after `pnpm run build`, for every pull request and push to main; on the release pull request only (its branch starts with `release-please--`), it also runs `typecheck`, `test` and `scripts/packed.sh` on Windows. It calls the shared gates (actionlint, zizmor, typos, dependency review and the Conventional Commits pull request title) and CodeQL from [LandinHaus/workflows](https://github.com/LandinHaus/workflows), pinned by commit SHA, and its job `title` refuses an em dash or emoji in the pull request title. It installs pnpm from [.github/pnpm/package-lock.json](.github/pnpm/package-lock.json), at the version of `packageManager` in `package.json`, and uv from [tools/uv-requirements.txt](tools/uv-requirements.txt). The required check is `checks`, which needs the shared gates; keep its name.
- The dev container ([.devcontainer](.devcontainer), for rootless Podman) has Node.js 26, pnpm from [.github/pnpm/package-lock.json](.github/pnpm/package-lock.json), uv at the version of [tools/uv-requirements.txt](tools/uv-requirements.txt) (`pnpm run check` compares them) and git, and runs the gates; commits happen on the host, whose `.git` it mounts read-only. Its `node_modules` is the host's folder, so install again on the side that runs next.
- Releases ([docs/releasing.md](docs/releasing.md)): release-please keeps one release pull request open from the Conventional Commits on `main`; its hand merge tags `v<x.y.z>`, and [release.yml](.github/workflows/release.yml) publishes `@cedarloom/app` to npm with provenance. The root `package.json` and that of `app` carry the same version, which only release-please changes; `core` and `use-cases` stay private at `0.0.0`.

## Before you push

- Run `pnpm run check:changed` after your last edit, before you report work or push. On the files changed against `origin/main` it runs the format, lint and characters checks and the tests related to them, and it runs `typecheck` in full ([lefthook.yml](lefthook.yml)). It skips untracked files: `git add` new files first. Never use `--no-verify`.
- Run `pnpm run check` after your last edit, before you open a pull request or mark it ready for review. Later pushes to an open pull request need only `check:changed`: CI runs `pnpm run check` on each.
- Git hooks are opt-in: `pnpm exec lefthook install`, once per clone, runs the same checks before a commit (on the staged files) and before a push (on the pushed files). Do not install them unless asked: `check:changed` covers them.
- Don't poll CI: wait with `gh run watch <run-id> --interval 30 --compact --exit-status` or `gh pr checks --watch --interval 30`.
- main stays releasable. A red main is fixed before anything else merges.

## Code

- Make the smallest change that does the whole task, including the callers, tests, fixtures, configuration and docs it breaks or changes. Add nothing speculative: no option, flag, layer, shim or "for later" code; name what you left out in one line of the report.
- Reuse in this order: code the repository has (extend it, never a parallel version; abstract at the second caller, not the first), the standard library or platform, an installed dependency, a maintained package (recent releases, a license the project allows, a size that fits; name it and why in the pull request), own code. A few own lines beat a new dependency.
- Validate where data enters (user input, files, the network, another process) and where a wrong value loses data or breaks security. Inside, trust the types, the framework and your own code: no guard or fallback for a case that cannot happen. An error you cannot handle propagates; never swallow it or hide it behind a default.
- One job per function, module and file, named after it; never `utils`, `helpers`, `common`, `misc` or `shared`. A unit that wants such a name has two jobs: split it.
- Keep the layers below: imports point down, never up. Code that gets a test takes the time, randomness and I/O it uses as parameters.
- Typed findings, refusals and API errors carry a code and parameters, never text; their messages live in the message catalogs. A code is the id of its message in [packages/core/src/messages/en.po](packages/core/src/messages/en.po): after editing it, run `pnpm --filter @cedarloom/core run messages` and commit the generated `en.json`, `de.json` and `catalog.ts`; `pnpm run check` fails while they are stale. The usage of `cedarloom-app` lives in [packages/app/src/messages/en.po](packages/app/src/messages/en.po), compiled with `pnpm --filter @cedarloom/app run messages` in the same way, and the UI's own text in [packages/ui/src/messages/en.po](packages/ui/src/messages/en.po), compiled with `pnpm --filter @cedarloom/ui run messages`.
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

Each package's `tsconfig.json` sets the `lib` and `types` of its layer, so typecheck refuses Node APIs in `core` and `ui` and DOM APIs in `core`. [packages/core/src/url.d.ts](packages/core/src/url.d.ts) declares the `URL` type that zod's declarations name, as a type only, and [packages/core/src/text-encoder.d.ts](packages/core/src/text-encoder.d.ts) the `TextEncoder` that Node.js and browsers both provide. Tests (`*.test.ts`) and scripts of `core` typecheck with its `tsconfig.node.json` and may use Node APIs; its production code may not. Oxlint ([.oxlintrc.json](.oxlintrc.json)) refuses `node:` imports in `ui` outside its e2e tests and config files and in `core` outside its tests and scripts (bare built-in names through `unicorn/prefer-node-protocol`), every workspace import the table does not allow, by package name or by relative path, and every triple-slash reference. `app` takes the UI as built files, never as an import.

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files or mocks), and runs at the single layer that owns the behavior.
- Never test copy or translations, CSS classes, constants, third-party libraries, private state, timing or call counts. When you touch such a test, delete it instead of updating it.
- Coverage has floors, in percent of lines. `pnpm run test` measures it with vitest and fails when a package falls below its floor in `thresholds` of [vitest.config.ts](vitest.config.ts). The step `changed-coverage` of `pnpm run check` ([scripts/changed-coverage.ts](scripts/changed-coverage.ts)) fails when the lines changed against `origin/main` (in CI against `HEAD^1`) fall below its `FLOOR`; it counts only the lines that coverage measures, so a change outside its `include` (such as `packages/ui` or `scripts/`) passes. The floors are fixed at 80 percent ([Testing](https://github.com/LandinHaus/handbook/blob/main/docs/testing.md#coverage)).
- A test written only to reach a floor breaks the rules above: it does not fail when a change is reverted.

## Public content

The repository is public, so everything written into it is public text: commits, branch names, pull request titles and bodies, `REUSE.toml` comments, this file, code comments, UI and CLI text.

- No reference to a private planning or tracking place: no repository slug, URL, issue number, decision ids, board names or line references into private docs.
- No decision or approval wording ("owner decision", "approved", decision dates) and no local paths.
- Docs, comments and messages state what holds, in a neutral tone.
- Public repositories may be named; private ones may not.

## Gates beside GitHub's

`pnpm run check` runs locally what GitHub's dependency review checks only in a pull request:

- `pnpm audit --audit-level high`: known vulnerabilities in every installed package.
- `pnpm run licenses`: [scripts/licenses.ts](scripts/licenses.ts) checks every dependency of every workspace package installed for the current platform (`pnpm licenses list --recursive`) against the allow-list in [.github/dependency-review-config.json](.github/dependency-review-config.json), which `checks.yml` passes to the dependency review of the shared gates. The exemptions for `caniuse-lite` (CC-BY-4.0 browser data) and `argparse` (Python-2.0, through `openapi-typescript`) are per package, because dependency review cannot scope a license by dependency type: each stays in `devDependencies` of build tooling and never goes into a shipped package. The exemptions for `path-is-inside` (MIT AND WTFPL), `unicode-match-property-value-ecmascript` (Unicode license AND MIT), `require-like` (MIT text, no license field) and `uri-js` (BSD-2-Clause AND BSD-2-Clause-Views) cover dependencies of Docusaurus that only build the site in `site/`.

## Licenses

[REUSE.toml](REUSE.toml) maps every path: everything own MIT, names and logos `LicenseRef-Brand`. A license text goes into `LICENSES/` with the first file that uses it.
