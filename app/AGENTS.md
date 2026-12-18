# AGENTS.md

## Commands

Node.js 26, pnpm 12 and uv. Install with `pnpm install --frozen-lockfile --ignore-scripts`.

- `pnpm run check:changed`: fast checks on files changed against `origin/main` plus full `typecheck` ([lefthook.yml](lefthook.yml)); `git add` new files first.
- `pnpm run check`: every gate ([scripts/check.sh](scripts/check.sh)).
- Single gates (`pnpm run <name>`): `typecheck`, `lint`, `format:check` (`format` writes), `test`, `knip`, `jscpd`, `licenses`. Keep `run`: `pnpm licenses` is built in.
- After changing server routes or schemas, run `pnpm run api` and commit [packages/app/openapi.json](packages/app/openapi.json) and [packages/ui/src/openapi.d.ts](packages/ui/src/openapi.d.ts); `pnpm run check` fails if stale.

Read the area guide before changing its area:

- [Build, CI and releases](docs/agents/build-and-ci.md): `packed` check, build, CI, dev container, releases.
- [UI tests and screenshots](docs/agents/ui-tests.md): Playwright e2e, screenshot baselines, showcase images, site app pages.
- [Messages](docs/agents/messages.md): `en.po` and `de.po` catalogs, compiling messages, locale selection.
- [Layers](docs/agents/layers.md): package layers, allowed imports and how typecheck and Oxlint enforce them.
- [Coverage, gates and licenses](docs/agents/gates.md): coverage floors, `check:changed`, `lefthook`, dependency and license gates, REUSE.

## Before you push

- Run `pnpm run check:changed` after your last edit, before reporting work or pushing; never use `--no-verify`.
- Run `pnpm run check` before opening a pull request or marking it ready; later pushes need only `check:changed`.
- Do not install git hooks unless asked (`check:changed` covers them).
- Pull request titles follow Conventional Commits with no em dash or emoji (CI's `title` job refuses them).
- Wait for CI with `gh run watch <run-id> --interval 30 --compact --exit-status` or `gh pr checks --watch --interval 30`; do not poll.
- `main` stays releasable; fix a red `main` before merging anything else.

## Code

- Make the smallest change that finishes the task, including callers, tests, fixtures, config and docs it breaks. Add no speculative option, flag, layer, shim or future code; name omissions in one report line.
- Reuse in order: repository code (extend it; abstract at the second caller), platform or standard library, installed dependency, maintained package under an allowed license (name and justify in the pull request), own code. A few own lines beat a new dependency.
- Validate where data enters (user input, files, network, another process) and where wrong values lose data or break security. Inside, trust types, the framework and own code: no guard or fallback for impossible cases. Propagate unhandled errors; never swallow or hide them behind defaults.
- One job per function, module and file, named after it; never `utils`, `helpers`, `common`, `misc` or `shared`. Split units with two jobs.
- Keep imports pointing down the package layers ([Layers](docs/agents/layers.md)). Tested code takes time, randomness and I/O as parameters.
- Typed findings, refusals and API errors carry codes and parameters, never text. Edit `en.po` and `de.po` together, run the package's `messages` script and commit generated files ([Messages](docs/agents/messages.md)).
- Remove code your change made unused. Leave unrelated code, comments and formatting untouched; report unrelated dead code.
- Comment only where code cannot say it: one line, why, not how.

## Tests

- Do not add tests by default. Add one only when it fails if your change is reverted, hardcodes expected values (never computed by production code, locales or mocks) and runs at the single owning layer.
- Never test copy, translations, CSS classes, constants, third-party libraries, private state, timing or call counts; delete such tests when you touch them.
- Coverage floors are fixed at 80 percent (`pnpm run test` and `changed-coverage`; [Coverage, gates and licenses](docs/agents/gates.md)). Never write a test only to reach a floor.

## Public content

This repository is public: commits, branch names, pull request titles and bodies, `REUSE.toml`, docs, code comments, UI and CLI text are public text.

- No reference to private planning or tracking: no repository slug, URL, issue number, decision id, board name or private doc reference.
- No decision or approval wording ("owner decision", "approved", decision dates) and no local paths.
- State what holds in a neutral tone. Public repositories may be named; private ones may not.
