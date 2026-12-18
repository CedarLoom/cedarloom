# Releasing

How `cedarloom-app` reaches npm, so that other projects can pin its version. A maintainer merges a release pull request by hand; that merge alone tags, creates the GitHub Release and publishes to npm with provenance.

## Rules

- release-please keeps one release pull request open from the Conventional Commits on `main`. A maintainer merges it by hand: no scheduled or automatic release, no auto-merge.
- `release.yml` on `main` publishes nothing without that merge: `publish` runs only when release-please created a release, which it does only for the merge commit of the release pull request, and the tag ruleset on `refs/tags/v*` (repository setup below) lets no one but the release App create, move or delete a release tag.
- npm trusted publishing (OIDC from GitHub Actions) with provenance; no npm token is stored anywhere ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)).
- Publishing is the shared workflow [publish-npm.yml](https://github.com/LandinHaus/workflows/blob/v0.3.0/.github/workflows/publish-npm.yml), pinned by commit SHA. Its job holds the OIDC token while it installs and builds the tagged commit, with install and publish scripts switched off.
- A published version is never replaced or unpublished: a bad release is deprecated with `npm deprecate` and fixed by the next release.
- License: MIT, in each package's `license` field and the `LICENSE` file of each tarball. `@cedarloom/app` declares `MIT AND OFL-1.1`, because its built UI bundles the Albert Sans fonts (`brand/fonts`, OFL-1.1), and ships their `OFL.txt`.

## Packages and versions

| Package              | npm name         | Published | Why                                                                                       |
| -------------------- | ---------------- | --------- | ----------------------------------------------------------------------------------------- |
| `packages/app`       | `@cedarloom/app` | yes       | `cedarloom-app`, started with `npx @cedarloom/app`; holds the built UI in `dist/ui`       |
| `packages/core`      | none             | no        | bundled into `app`                                                                        |
| `packages/use-cases` | none             | no        | bundled into `app`                                                                        |
| `packages/ui`        | none             | no        | bundled by Vite into `app`'s `dist/ui`; `app` takes it as built files, never as an import |
| root                 | none             | no        | the workspace                                                                             |

- One release for all packages ([release-please-config.json](../release-please-config.json)): one release-please package at the root, `release-type: node`, with `extra-files` that set the version in the `package.json` of every package under `packages/`. The root and every package always carry the same version; only release-please changes it. `core`, `ui` and `use-cases` stay private: the build inlines them into `app` of the same commit.
- `core` and `use-cases` reach users only inside `app`, so the published package depends on no other CedarLoom package on the registry. Third-party dependencies are exact (`savePrefix: ""` and the catalog): a security fix in a dependency reaches users only through a new CedarLoom release.
- The first version is 0.1.0 (`initial-version` with the empty manifest [.release-please-manifest.json](../.release-please-manifest.json)). `bump-minor-pre-major`: before 1.0.0 a breaking change bumps the minor version.
- The tag is `v<x.y.z>`; release-please creates it and the GitHub Release itself. The release pull request title is `chore(main): release app v<x.y.z>`. The job `finish` names the Release `app v<x.y.z>` and rewrites its notes as one flat list ([LandinHaus/handbook decision 0020](https://github.com/LandinHaus/handbook/blob/main/docs/decisions/0020-release-process.md)).

## The release workflow

[release.yml](../.github/workflows/release.yml) runs on every push to `main`.

| Job              | Runs when                                 | Permissions                                                         | Does                                                                                                                                                                                                                                                                     |
| ---------------- | ----------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `release-please` | every push to `main`                      | `contents`, `pull-requests`, `issues`: write; environment `release` | opens or updates the release pull request with a token of the release App (repository variable `RELEASE_APP_CLIENT_ID`, secret `RELEASE_APP_PRIVATE_KEY` of the environment `release`), else `GITHUB_TOKEN`; on the merge of one, creates the tag and the GitHub Release |
| `publish`        | after `release-please` created a release  | `id-token: write`, `contents: read`; environment `npm`              | calls the shared workflow with the release tag, Node.js 26, `pnpm run build` and the environment `npm`: it checks out the tag, installs, builds and runs `pnpm publish -r --provenance`, which skips versions already on npm                                             |
| `smoke`          | after `publish` succeeded; Linux, Windows | none                                                                | in an empty folder, waits up to 10 minutes until `npm view` finds the version, then runs `cedarloom-app --version` through `npx` from the registry, up to 5 times, and expects the version                                                                               |
| `finish`         | after `release-please` created a release  | `contents: write`                                                   | names the GitHub Release `app v<x.y.z>` and rewrites its notes as one flat list with the shared `finish-release` action of LandinHaus/workflows                                                                                                                          |

- The shared workflow takes pnpm from `packageManager` in the root `package.json`, which `pnpm run check` holds at the version of [tools/pnpm/package.json](../tools/pnpm/package.json): a pnpm update changes both files and `pnpm-lock.yaml`.
- GitHub keeps one pending `release-please` job. When a later push replaces the one of the release merge, the later run creates the release and publishes the tagged commit, and the provenance names the later commit.
- The npm trusted publisher of each package names the repository `CedarLoom/app`, the workflow file `release.yml` and the environment `npm`. That environment allows the deployment branch `main` only, so a workflow pushed on another branch cannot publish. npm requires `repository.url` in each published `package.json` to match `https://github.com/CedarLoom/app`.
- The release App's private key is a secret of the environment `release` (deployment branch `main` only, no reviewer), which only the `release-please` job uses. A workflow file pushed on another branch runs on that push; it could read a repository secret, but not this one. The App token covers this repository only, with the three permissions of the job.

## Checks

- The release pull request passes the required check `checks` like any pull request. `checks` runs `scripts/packed.sh` on Linux and Windows, so the tarball installs and runs at the version the release pull request sets before it can merge.
- With the release App token the release pull request starts its checks by itself; with `GITHUB_TOKEN` they do not start on their own, a maintainer starts them, and the tag ruleset refuses the release tag, so a release needs the App.
- After the publish, `smoke` confirms the published package from the registry on Linux and Windows.

## Recovery when a release does not publish

A failed `publish` or `smoke` is repeated with "Re-run failed jobs" on the run that created the release. "Re-run all jobs" does not publish: release-please reports no new release, so `publish` is skipped. When rerunning cannot help (the content of the tagged commit is at fault, or release-please failed after it created the release, so `publish` never ran):

1. Push the fix to `main` with a `fix:` commit and merge the next release pull request (the next patch version).
2. The stuck version stays a tag and a GitHub Release without (all of) its npm packages: edit its release notes to say so.
3. Deprecate the packages of the stuck version that did publish with `npm deprecate`.

## Repository setup

Done once: the environments `release` and `npm` (deployment branch `main`, no required reviewer), the release App on `CedarLoom/app` with the variable `RELEASE_APP_CLIENT_ID` and, in `release`, the secret `RELEASE_APP_PRIVATE_KEY`, the tag ruleset on `refs/tags/v*` with the release App as its only bypass actor, and in the Actions allowlist `LandinHaus/workflows/.github/workflows/*@*`, `LandinHaus/workflows/actions/*@*` and `pnpm/action-setup@*`. A release then needs nothing but the merge of the release pull request.

## One-time setup for a new package

npm accepts a trusted publisher only for a package that already exists on the registry ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a new trusted publisher expires unless a publish uses it within 2 days ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)). For each new public package, once, before its first release:

1. Create the name: stage a `0.0.0` placeholder with `npm stage publish` from a maintainer's account (staged publishing creates a package that does not exist: [npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)), with license `MIT` and `repository.url` `https://github.com/CedarLoom/app` with the package's `directory`.
2. On `https://www.npmjs.com/package/<name>/access`: add the trusted publisher (GitHub Actions, organization `CedarLoom`, repository `app`, workflow `release.yml`, environment `npm`, allowed actions: `npm publish`), and set publishing access to "Require two-factor authentication and disallow tokens".
3. Merge the release pull request within 2 days. A trusted publisher that expired cannot be edited: delete it and add it again on the same page.
