# Coverage, gates and licenses

The coverage floors, local fast checks, the local counterparts of GitHub's dependency review, and the license mapping. Read it when a gate fails or before adding a dependency.

Coverage has floors, in percent of lines. `pnpm run test` measures it with vitest and fails when a package falls below its floor in `thresholds` of [vitest.config.ts](../../vitest.config.ts). The step `changed-coverage` of `pnpm run check` ([scripts/changed-coverage.ts](../../scripts/changed-coverage.ts)) fails when the lines changed against `origin/main` (in CI against `HEAD^1`) fall below its `FLOOR`; it counts only the lines that coverage measures, so a change outside its `include` (such as `packages/ui` or `scripts/`) passes. The floors are fixed at 80 percent ([Testing](https://github.com/LandinHaus/handbook/blob/main/docs/testing.md#coverage)).

## Local fast checks and git hooks

`pnpm run check:changed` runs the fast checks of [lefthook.yml](../../lefthook.yml) on the files changed against `origin/main` (format, lint, forbidden characters and related tests) and `typecheck` in full. It skips untracked files: `git add` new files first. It fails when `origin/main` or the merge base is missing: run `git fetch origin main` (with `--unshallow` in a shallow clone) and repeat.

Git hooks are opt-in: `pnpm exec lefthook install`, once per clone, runs the same checks before a commit (on the staged files) and before a push (on the pushed files). Do not install them unless asked: `check:changed` covers them.

## Gates beside GitHub's

A new third-party dependency must have recent releases, a license the allow-list permits and a size that fits; name it and why in the pull request. `pnpm run check` runs locally what GitHub's dependency review checks only in a pull request:

- `pnpm audit --audit-level high`: known vulnerabilities in every installed package.
- `pnpm run licenses`: [scripts/licenses.ts](../../scripts/licenses.ts) checks every dependency of every workspace package installed for the current platform (`pnpm licenses list --recursive`) against the allow-list in [.github/dependency-review-config.json](../../.github/dependency-review-config.json), which `checks.yml` passes to the dependency review of the shared gates. The exemption for `argparse` (Python-2.0, through `openapi-typescript`) is per package, because dependency review cannot scope a license by dependency type: it stays in `devDependencies` of build tooling and never goes into a shipped package.

## Licenses

[REUSE.toml](../../REUSE.toml) maps every path: everything own MIT, names and logos `LicenseRef-Brand`. A license text goes into `LICENSES/` with the first file that uses it.
