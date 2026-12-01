# Release plan

How the `cedarloom` and `cloom` commands and `cedarloom-app` reach npm, so that other projects can pin a CLI version. A maintainer merges a release pull request by hand; that merge alone tags, creates the GitHub Release and publishes to npm with provenance. Tracked in CedarLoom/app#106.

## Rules

- release-please keeps one release pull request open from the Conventional Commits on `main`. A maintainer merges it by hand: no scheduled, weekly or automatic release, no auto-merge.
- Nothing publishes without that merge: the publish jobs build only the commit that a release tag `v<x.y.z>` names, and release-please creates that tag only for the merge commit of the release pull request.
- npm trusted publishing (OIDC from GitHub Actions) with provenance; no npm token is stored anywhere ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)).
- The job that holds the OIDC token runs no repository code: it publishes tarballs another job built and checked.
- The first version is 0.1.0.
- License: MIT, in each package's `license` field and the `LICENSE` file of each tarball. `@cedarloom/app` declares `MIT AND OFL-1.1`, because its built UI bundles the Albert Sans fonts (`brand/fonts`, OFL-1.1), and ships `brand/fonts/OFL.txt`.

The setup follows CedarLoom/cedarloom's [release.yml](https://github.com/CedarLoom/cedarloom/blob/main/.github/workflows/release.yml) and [release-please-config.json](https://github.com/CedarLoom/cedarloom/blob/main/release-please-config.json): a release GitHub App token when the variable `RELEASE_APP_CLIENT_ID` is set, else `GITHUB_TOKEN`; `permissions: {}` at the top and per job; concurrency per job, so a later push never cancels the release run; actions pinned by commit SHA; `bump-minor-pre-major`.

## 1. Packages and npm names

| Package              | npm name               | Published | Why                                                                                       |
| -------------------- | ---------------------- | --------- | ----------------------------------------------------------------------------------------- |
| `packages/cli`       | `@cedarloom/cli`       | yes       | the `cedarloom` and `cloom` commands                                                      |
| `packages/app`       | `@cedarloom/app`       | yes       | `cedarloom-app`, started with `npx @cedarloom/app`; holds the built UI in `dist/ui`       |
| `packages/core`      | `@cedarloom/core`      | yes       | a runtime dependency of `cli` and `app`                                                   |
| `packages/use-cases` | `@cedarloom/use-cases` | yes       | a runtime dependency of `cli` and `app`                                                   |
| `packages/ui`        | none                   | no        | bundled by Vite into `app`'s `dist/ui`; `app` takes it as built files, never as an import |
| root                 | none                   | no        | the workspace                                                                             |

- The names are the workspace names the packages carry today, in the `@cedarloom` scope. `npm view` answers 404 for all four, and for `cedarloom`, `cloom` and `cedarloom-app` (checked 2026-12-01). The registry knows the scope `cedarloom` with no packages (`https://registry.npmjs.org/-/org/cedarloom/package` answers `{}`, an unknown scope answers 404); which account holds it needs a logged-in check by the maintainer (confidence medium that it is the project's organization).
- Rejected: an unscoped `cedarloom` package for the CLI. It would allow `npx cedarloom`, but splits the names between scoped and unscoped and leaves `core` and `use-cases` scoped anyway. With the scoped name the command is `npx --package @cedarloom/cli cedarloom`; a project that pins the CLI installs `@cedarloom/cli` as a dependency and needs no `npx`.
- Rejected: bundling `core` and `use-cases` into `cli` and `app` to publish two packages. It needs a bundler the repository does not have; the packed check already installs the separate tarballs.

## 2. release-please mode, versions and tags

- One release for all packages: one release-please package at the root path `.`, `release-type: node`, with `extra-files` that set `$.version` in the `package.json` of `core`, `use-cases`, `cli` and `app`. All four always carry the same version.
- Why one version: `pnpm pack` turns `workspace:*` into the exact version of the dependency, so `cli` 0.1.0 requires `core` 0.1.0; `app` ships the UI of the same commit; a change in `ui` or `core` reaches users only through `app` or `cli`.
- Third-party dependencies are pinned too: with `savePrefix: ""` and the catalog, the packed packages require exact versions (for example `zod` 4.6.7). A security fix in a dependency reaches users only through a new CedarLoom release.
- Rejected: one component per package with the `linked-versions` plugin, as in CedarLoom/cedarloom. There the plugins install separately and each gets its own tag; here no package has a consumer of its own, and per-package changelogs and tags would only repeat the same version four times.
- The first version: `"initial-version": "0.1.0"` in the config and an empty manifest `{}`, so the first release pull request proposes 0.1.0 whatever commit types came before ([config schema](https://github.com/googleapis/release-please/blob/main/schemas/config.json)). Rejected: `release-as`, which the schema marks deprecated and needs a second pull request to remove.
- `bump-minor-pre-major: true`: before 1.0.0 a breaking change bumps the minor version.
- Tag `v<x.y.z>` (`include-component-in-tag: false`), and release-please creates the tag and the GitHub Release itself. Rejected: `skip-github-release` with an own tagging job, as in CedarLoom/cedarloom; it exists there for one tag per plugin and the `stable` branch, neither of which this repository has.
- The release pull request title is release-please's `chore(main): release <x.y.z>`, which passes the required `conventional` check; its squash commit is a `chore`.

## 3. The release workflow

One file, `.github/workflows/release.yml`, on `push` to `main` only (no `schedule`, no `workflow_dispatch`).

| Job              | Runs when                                                                                                                                                                                   | Permissions                                            | Does                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release-please` | every push to `main`                                                                                                                                                                        | `contents`, `pull-requests`, `issues`: write           | `googleapis/release-please-action` v5 with the App token or `GITHUB_TOKEN`: opens or updates the release pull request; on the merge of one, creates the tag and the GitHub Release                                                                                                                                                                                                    |
| `build`          | after `release-please`, also when it failed: the tag `v<version>` (the version of the root `package.json` on `main`) exists and npm lacks that version of at least one of the four packages | `contents: read`                                       | checks out the commit the tag names (not the pushed commit), installs as `checks.yml` does (`--frozen-lockfile --ignore-scripts`), runs `pnpm run build` and `scripts/packed.sh` with an output folder, which packs the four packages, installs them in an empty folder, checks that `cedarloom`, `cloom` and `cedarloom-app` print the version, and keeps the tarballs; uploads them |
| `publish`        | after `build`                                                                                                                                                                               | `id-token: write`, `contents: read`; environment `npm` | no checkout: downloads the tarballs, sets up Node 26 with `registry-url: https://registry.npmjs.org`, fails when `npm --version` is below 11.5.1, then `npm publish <tarball> --provenance --access public` for `core`, `use-cases`, `app`, `cli` in that order, skipping a version `npm view` already finds                                                                          |
| `smoke`          | after `publish` succeeded, or on a rerun (`github.run_attempt > 1`) while the release tag exists, so a rerun repeats it after the gate skipped a published version; Linux, macOS, Windows   | none                                                   | in an empty temporary folder, waits until `npm view` finds the version, then (retrying each install a bounded number of times, since a registry edge may lag behind `npm view`) runs `npx --yes --package @cedarloom/cli@<v> cedarloom --version`, the same for `cloom`, and `npx --yes @cedarloom/app@<v> --version`, each expected to print `<v>`                                   |

- `npm publish` of tarballs from `pnpm pack`, not `pnpm publish`: `pnpm pack` already replaces `workspace:` and `catalog:` and applies `publishConfig.exports`, and the npm CLI performs the OIDC exchange and attaches provenance ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers), npm CLI 11.5.1 or later). `pnpm publish` would run the packages' `prepack` builds in the job that holds the OIDC token. `--provenance` is explicit although trusted publishing adds provenance by itself.
- Order: dependencies first, so no published version points at a dependency that is not yet on the registry.
- Rerun: every step skips what an earlier run did, so "Re-run failed jobs" continues where a run stopped. The gate reads the tag and the registry instead of release-please's `release_created` output, which a rerun no longer reports once the GitHub Release exists: when release-please creates the Release and then fails on the next release pull request, a rerun still builds and publishes. The `release-please` job shares one concurrency group, so a later push may replace its pending run of the release merge; the later run then creates the tag on the release merge commit, and its `build` job builds that tagged commit, so the release still publishes. The gate looks at the latest release only: the next release pull request merges after the last release is on npm and `smoke` passed, or when a rerun cannot succeed (below). A published version cannot be replaced: a bad release is deprecated with `npm deprecate` and fixed by the next release, never unpublished.
- The gate: before the first release pull request merges, the root `package.json` has no `version`, and the gate skips `build` without failing. For each package, only "not found" counts as missing: `npm view` answers E404 for an unknown package and empty output with exit code 0 for an unknown version; any other error fails the job, so it neither skips nor publishes.
- Recovery when the tagged commit cannot publish: every rerun rebuilds the same tagged commit, so a failure in its content (npm rejects a package, a check fails only on the runner) stays. Then the fix goes to `main` with a `fix:` commit and the next release pull request (the next patch version) merges; the gate follows the new root version. The stuck version stays a tag and a GitHub Release without (all of) its npm packages, which its release notes state; packages of it that did publish are deprecated with `npm deprecate`.
- The npm trusted publisher of each package names the repository `CedarLoom/app`, the workflow file `release.yml` and the environment `npm`; a token from any other workflow, branch or environment cannot publish. npm requires `repository.url` in each published `package.json` to match `https://github.com/CedarLoom/app`.
- The environment `npm` has no required reviewer, only the deployment branch rule `main`: merging the release pull request by hand is the approval.
- Rejected: npm staged publishing with a second approval on npmjs.com. The hand merge of the release pull request is already the approval; a second step adds work per release and nothing the environment protection does not cover.

## 4. Checks

- The release pull request passes the required checks `checks`, `conventional` and `dependency-review` like any pull request. `checks` runs `scripts/packed.sh`, so the tarballs install and run at the version the release pull request sets before it can merge. The macOS and Windows jobs of `checks.yml` run `scripts/packed.sh` too, so a bin that breaks on one system only fails before the merge, not after the publish.
- With the release App token the release pull request starts its checks by itself; with `GITHUB_TOKEN` they do not start on their own, and a maintainer starts them (CedarLoom/cedarloom's `release.yml` has the same fallback).
- After the publish, `smoke` confirms the published packages from the registry on Linux, macOS and Windows with Node 26.

## 5. One-time steps for the maintainer

npm accepts a trusted publisher only for a package that already exists on the registry ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a new trusted publisher expires unless a publish uses it within 2 days. Hence a fixed sequence:

1. Before the release workflow pull request merges:
   - npm: confirm the `@cedarloom` organization holds the scope and that the publishing account has two-factor authentication.
   - GitHub: install the CedarLoom release App on `CedarLoom/app` (contents, pull requests and issues: read and write), set the repository variable `RELEASE_APP_CLIENT_ID` and the secret `RELEASE_APP_PRIVATE_KEY`, so the first release pull request starts its checks by itself.
   - GitHub: create the environment `npm` with deployment branches limited to `main` and no required reviewer.
2. The release workflow pull request (pull request 3) merges. release-please opens the 0.1.0 release pull request at once; its changelog lists every commit of the repository's history (empty manifest, no `bootstrap-sha`) and can be edited in that pull request.
3. In one session, the maintainer publishes by hand, with two-factor authentication and no stored token, a placeholder `0.0.0` of each of `@cedarloom/core`, `@cedarloom/use-cases`, `@cedarloom/cli` and `@cedarloom/app`: license `MIT` and `repository.url` `https://github.com/CedarLoom/app` with the package's `directory`.
4. In the same session, the maintainer adds a trusted publisher to each of the four packages: GitHub Actions, organization `CedarLoom`, repository `app`, workflow `release.yml`, environment `npm`, allowed actions: `npm publish` enabled (npm allows only `npm stage publish` unless direct publishing is enabled).
5. Within 2 days, the maintainer merges the 0.1.0 release pull request by hand once its checks pass. A trusted publisher that expired cannot be edited: it is revoked and created again ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)).
6. After 0.1.0 is on npm: set each package to require two-factor authentication and disallow tokens, so only the trusted publisher can publish, and deprecate the `0.0.0` placeholders with `npm deprecate`.

## 6. Pull requests

1. `docs: release plan` (this one). Changes no workflow file. Done when the plan is on `main`.
2. `build: publishable packages`. Changes no workflow file. Done when:
   - `core`, `use-cases`, `cli` and `app` drop `private` and gain `repository` (with `directory`) and `publishConfig.access: public`; `app` declares `license` `MIT AND OFL-1.1` and ships `brand/fonts/OFL.txt` in its tarball.
   - `app` builds its TypeScript to `dist` like `cli` (Node does not strip types under `node_modules`) and exports `dist` when packed. Its build uses a tsconfig with `src` only (the package's `tsconfig.json` also includes `scripts`, outside `--rootDir src`), and `src/index.ts` no longer imports `../package.json` (also outside `rootDir`): the bin passes the manifest in, as `cli`'s bin does.
   - The `app` build first clears `dist` and compiles into it, then copies the UI into `dist/ui`, so the compile step never deletes the UI. Packing `app` fails when `dist/ui/index.html` is missing.
   - The `tsc` builds of `core`, `use-cases`, `cli` and `app` emit declarations (`--declaration`), and each `publishConfig.exports` has a `types` condition, so a strict TypeScript project can import the packages.
   - `scripts/packed.sh` builds `ui` before it packs `app`, packs all four, runs `cedarloom-app --version` too, checks that the installed `@cedarloom/app` holds `dist/ui/index.html` and `OFL.txt` and that each installed package holds `LICENSE`, and keeps the tarballs in a folder when given one.
   - `openapi-types` moves from `app`'s `dependencies` to `devDependencies` (no file in `src` or `scripts` imports it, so it is needed at most for typecheck); the OpenAPI document's `info.version` is the manifest version instead of `0.0.0`, and `openapi.json` is regenerated.
   - `pnpm run check` passes; no packed `package.json` holds `workspace:` or `catalog:`.
3. `ci: release workflow with release-please and npm provenance`. Changes workflow files: maintainer approval. Done when:
   - `release.yml`, `release-please-config.json` and `.release-please-manifest.json` as above, with the gate's edge cases and `smoke`'s bounded retries of section 3.
   - The macOS and Windows jobs of `checks.yml` run `scripts/packed.sh`.
   - `docs/releasing.md` replaces this plan, carries the one-time sequence of section 5 and the recovery path of section 3, and AGENTS.md links it.
   - `pnpm run check` passes (actionlint, zizmor); after the merge the first release pull request proposes 0.1.0 in the five `package.json` files and its required checks pass.
4. The release pull request for 0.1.0 (release-please). Changes no workflow file. Done when it is merged by hand after steps 3 and 4 of section 5; the four packages are on npm at 0.1.0 with provenance (`npm view @cedarloom/cli@0.1.0 dist.attestations`); `smoke` passes on the three systems; the GitHub Release `v0.1.0` exists.
5. `docs: install from npm`, after `smoke` passed. Changes no workflow file. Done when README and the site show `npx @cedarloom/app` and `npm install @cedarloom/cli` instead of running from a clone.
