# Releasing

How the `cedarloom` and `cloom` commands and `cedarloom-app` reach npm, so that other projects can pin a CLI version. A maintainer merges a release pull request by hand; that merge alone tags, creates the GitHub Release and publishes to npm with provenance.

## Rules

- release-please keeps one release pull request open from the Conventional Commits on `main`. A maintainer merges it by hand: no scheduled or automatic release, no auto-merge.
- Nothing publishes without that merge: the publish jobs build only the commit that a release tag `v<x.y.z>` names, release-please creates that tag only for the merge commit of the release pull request, and the tag ruleset on `refs/tags/v*` (one-time setup below) lets no one but the release App create, move or delete such a tag.
- npm trusted publishing (OIDC from GitHub Actions) with provenance; no npm token is stored anywhere ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)).
- The job that holds the OIDC token runs no repository code: it publishes tarballs another job built and checked.
- A published version is never replaced or unpublished: a bad release is deprecated with `npm deprecate` and fixed by the next release.
- License: MIT, in each package's `license` field and the `LICENSE` file of each tarball. `@cedarloom/app` declares `MIT AND OFL-1.1`, because its built UI bundles the Albert Sans fonts (`brand/fonts`, OFL-1.1), and ships their `OFL.txt`.

## Packages and versions

| Package              | npm name         | Published | Why                                                                                       |
| -------------------- | ---------------- | --------- | ----------------------------------------------------------------------------------------- |
| `packages/cli`       | `@cedarloom/cli` | yes       | the `cedarloom` and `cloom` commands                                                      |
| `packages/app`       | `@cedarloom/app` | yes       | `cedarloom-app`, started with `npx @cedarloom/app`; holds the built UI in `dist/ui`       |
| `packages/core`      | none             | no        | bundled into `cli` and `app`                                                              |
| `packages/use-cases` | none             | no        | bundled into `cli` and `app`                                                              |
| `packages/ui`        | none             | no        | bundled by Vite into `app`'s `dist/ui`; `app` takes it as built files, never as an import |
| root                 | none             | no        | the workspace                                                                             |

- One release for all packages ([release-please-config.json](../release-please-config.json)): one release-please package at the root, `release-type: node`, with `extra-files` that set the version in the `package.json` of `cli` and `app`. The root, `cli` and `app` always carry the same version; only release-please changes it. `core` and `use-cases` stay private at `0.0.0`: their builds inline them into `cli` and `app` of the same commit.
- `core` and `use-cases` reach users only inside `cli` and `app`, so the two published packages depend on no other CedarLoom package on the registry. Third-party dependencies are exact (`savePrefix: ""` and the catalog): a security fix in a dependency reaches users only through a new CedarLoom release.
- The first version is 0.1.0 (`initial-version` with the empty manifest [.release-please-manifest.json](../.release-please-manifest.json)). `bump-minor-pre-major`: before 1.0.0 a breaking change bumps the minor version.
- The tag is `v<x.y.z>`; release-please creates it and the GitHub Release itself. The release pull request title is `chore(main): release <x.y.z>`.

## The release workflow

[release.yml](../.github/workflows/release.yml) runs on every push to `main`.

| Job              | Runs when                                                                                         | Permissions                                                         | Does                                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `release-please` | every push to `main`                                                                              | `contents`, `pull-requests`, `issues`: write; environment `release` | opens or updates the release pull request with a token of the release App (repository variable `RELEASE_APP_CLIENT_ID`, secret `RELEASE_APP_PRIVATE_KEY` of the environment `release`), else `GITHUB_TOKEN`; on the merge of one, creates the tag and the GitHub Release |
| `build`          | after `release-please`, also when it failed; the gate below finds the tag and a package npm lacks | `contents: read`                                                    | checks out the run's commit, which the gate found the tag names, checks that the `package.json` files of the root, `cli` and `app` carry the version, runs `pnpm run build` and `scripts/packed.sh`, and uploads the tarballs of `cli` and `app`                         |
| `publish`        | after `build`, when a package is missing                                                          | `id-token: write`, `contents: read`; environment `npm`              | no checkout: downloads the tarballs, requires npm 11.5.1 or later, then `npm publish <tarball> --provenance --access public` for `app` and `cli`, skipping a version `npm view` already finds                                                                            |
| `smoke`          | after `publish` succeeded, or on a rerun while the release tag exists; Linux, macOS, Windows      | none                                                                | in an empty folder, waits up to 10 minutes until `npm view` finds the version, then runs `cedarloom`, `cloom` and `cedarloom-app --version` through `npx` from the registry, each up to 5 times, and expects the version                                                 |

- The gate: it reads the version of the root `package.json` of the pushed commit. Without a version (before the first release) or without the tag `v<version>`, `build` skips its steps without failing. For each package, only "not found" counts as missing: `npm view` answering E404, or empty output with exit code 0; any other error fails the job, so it neither skips nor publishes.
- The gate reads the tag and the registry instead of release-please's outputs, which a rerun no longer reports once the GitHub Release exists. Every step skips what an earlier run did, so "Re-run failed jobs" continues where a run stopped, and "Re-run all jobs" repeats `smoke`.
- Only the run of the commit the release tag names publishes: npm provenance records the run's commit, so a run of a later commit that finds a package missing fails instead of publishing tarballs of another commit. Concurrency is per job, so a later push never cancels a running job of the release merge's run; when a later push replaced its pending `release-please` or `build` job, the later run's gate fails (after creating the tag, if release-please had not yet), and the release merge's run is rerun ("Re-run all jobs") to publish. A push that lands while the release merge's run is still publishing gets a red Release run for the same reason; it needs no action once that run has published. The gate looks at the latest release only: merge the next release pull request after the last release is on npm and `smoke` passed, or when the recovery below applies.
- The npm trusted publisher of each package names the repository `CedarLoom/app`, the workflow file `release.yml` and the environment `npm`; a token from any other workflow, branch or environment cannot publish. npm requires `repository.url` in each published `package.json` to match `https://github.com/CedarLoom/app`.
- The environment `npm` has no required reviewer, only the deployment branch rule `main`: merging the release pull request by hand is the approval.
- The release App's private key is a secret of the environment `release` (deployment branch `main` only, no reviewer), which only the `release-please` job uses. A workflow file pushed on another branch runs on that push; it could read a repository secret, but not this one. The App token covers this repository only, with the three permissions of the job.

## Checks

- The release pull request passes the required checks `checks`, `conventional` and `dependency-review` like any pull request. `checks` runs `scripts/packed.sh` on Linux, macOS and Windows, so the tarballs install and run at the version the release pull request sets before it can merge.
- With the release App token the release pull request starts its checks by itself; with `GITHUB_TOKEN` they do not start on their own, a maintainer starts them, and the tag ruleset refuses the release tag, so a release needs the App.
- After the publish, `smoke` confirms the published packages from the registry on Linux, macOS and Windows.

## Recovery when a tagged commit cannot publish

A failed release is rerun from the run of the release merge; a run of any later commit refuses to publish it (above). "Re-run failed jobs" keeps a `build` that succeeded and reuses its tarballs while their artifact exists (7 days); after that, use "Re-run all jobs", which builds them again. Either way the tarballs come from the same tagged commit, so a failure in its content (npm rejects a package, a check fails only on the runner) stays. Then:

1. Push the fix to `main` with a `fix:` commit and merge the next release pull request (the next patch version); the gate follows the new root version.
2. The stuck version stays a tag and a GitHub Release without (all of) its npm packages: edit its release notes to say so.
3. Deprecate the packages of the stuck version that did publish with `npm deprecate`.

## One-time setup for the first release

npm accepts a trusted publisher only for a package that already exists on the registry ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a new trusted publisher expires unless a publish uses it within 2 days. Hence a fixed sequence:

1. Before the release workflow is on `main`:
   - npm: confirm the `@cedarloom` organization holds the scope and that the publishing account has two-factor authentication.
   - GitHub: create the environments `release` and `npm`, each with deployment branches limited to `main` and no required reviewer.
   - GitHub: install the CedarLoom release App on `CedarLoom/app` (contents, pull requests and issues: read and write), set the repository variable `RELEASE_APP_CLIENT_ID` and, in the environment `release`, the secret `RELEASE_APP_PRIVATE_KEY`, so the first release pull request starts its checks by itself.
   - GitHub: a tag ruleset on `refs/tags/v*` that restricts creations, updates and deletions, with the release App as its only bypass actor.
2. The release workflow reaches `main`. release-please opens the 0.1.0 release pull request at once; its changelog lists every commit of the repository's history and can be edited in that pull request.
3. In one session, publish by hand, with two-factor authentication and no stored token, a placeholder `0.0.0` of `@cedarloom/cli` and of `@cedarloom/app`: license `MIT` and `repository.url` `https://github.com/CedarLoom/app` with the package's `directory`.
4. In the same session, add a trusted publisher to each of the two packages: GitHub Actions, organization `CedarLoom`, repository `app`, workflow `release.yml`, environment `npm`, allowed actions: `npm publish` enabled (npm allows only `npm stage publish` unless direct publishing is enabled).
5. Within 2 days, merge the 0.1.0 release pull request by hand once its checks pass. A trusted publisher that expired cannot be edited: revoke it and create it again ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)).
6. After 0.1.0 is on npm (`npm view @cedarloom/cli@0.1.0 dist.attestations`) and `smoke` passed: set each package to require two-factor authentication and disallow tokens, so only the trusted publisher can publish, and deprecate the `0.0.0` placeholders with `npm deprecate`.
