# Gates and licenses

The local counterparts of GitHub's dependency review, and the license mapping. Read it when a gate fails or before adding a dependency.

## Gates beside GitHub's

A new third-party dependency must have recent releases, a license the allow-list permits and a size that fits; name it and why in the pull request. The app's check runs locally what GitHub's dependency review checks only in a pull request:

- `pnpm audit --audit-level high`: known vulnerabilities in every installed package.
- `pnpm run licenses`: [scripts/licenses.ts](../../scripts/licenses.ts) checks every dependency of every workspace package installed for the current platform (`pnpm licenses list --recursive`) against the allow-list in [.github/dependency-review-config.json](../../../.github/dependency-review-config.json), which the dependency review of the repository's `ci.yml` reads as its config file. The exemption for `argparse` (Python-2.0, through `openapi-typescript`) is per package, because dependency review cannot scope a license by dependency type: it stays in `devDependencies` of build tooling and never goes into a shipped package. The exemption for `caniuse-lite` (CC-BY-4.0, browser data of the site's build) holds for the same reason; the allow-list binds the whole repository, the site included.

## Licenses

The repository's [REUSE.toml](../../../REUSE.toml) maps every path of the app: everything own MIT, names and logos `LicenseRef-Brand`. The Albert Sans fonts come with `@cedarloom/brand` under OFL-1.1.
