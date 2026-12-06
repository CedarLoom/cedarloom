# Releasing

A release ships the plugins and the `cedarloom` command (`cli/`), which goes to npm as `@cedarloom/cli`. No workflow merges the release pull request or enables auto-merge on it: the owner merges it on GitHub.

## Branches and commits

- Pull requests target `main` and are squash-merged. The title is a Conventional Commit (`.github/workflows/pr-title.yml`) and becomes the changelog line.
- `docs`, `refactor`, `test`, `chore` and `ci` release nothing, nor does a commit that changes only `site/` (`exclude-paths`). Below 1.0, `feat` and breaking changes raise the minor version, `fix` and `perf` the patch. A `release-as` on the package in `release-please-config.json` sets the next version instead, and comes out after the release it names.
- The branch `stable` points at the latest release: users add the marketplace at it.

## Release flow

1. On every push to `main`, after the job `release`, release-please (`.github/workflows/release.yml`, `release-please-config.json`, `.release-please-manifest.json`) keeps one release pull request open, titled `chore(main): release cedarloom <x.y.z>`, with the new version and changelog.
   - One package, the repository root with the component `cedarloom`, owns the version of every plugin and of the `cedarloom` command: release-please sets it in each `plugins/*/.claude-plugin/plugin.json` and `plugins/*/.codex-plugin/plugin.json` and in `cli/package.json` (`extra-files`).
   - The changes of all plugins go to the root `CHANGELOG.md`; `plugins/*/CHANGELOG.md` hold each plugin's changelog up to 0.13.0.
2. The owner merges the release pull request on GitHub ([GitHub guard](plugins.md#github-guard)) once the last `Checks` run on `main` passed: the job `release` waits for no check, and in a private repository the macOS plugin tests run only on pushes to `main`.
   - Every plugin in `.claude-plugin/marketplace.json` holds at least one skill, or an adapter command, before the first release that includes it: every release ships every plugin, and no check catches an empty one.
3. The job `release` creates one Release, `CedarLoom v<x.y.z>` (marked latest), on the new tag `cedarloom-v<x.y.z>` with the version's section of `CHANGELOG.md`, moves `stable` to the tagged commit and labels the release pull request `autorelease: tagged`. release-please then opens the next release pull request from the commits after the new tag.
4. The job `npm` then publishes `cli/` of the tagged commit to npm ([npm](#npm)).
5. A failed step moves nothing after it, and a rerun of the job skips the steps an earlier run did. Until the label changes, release-please opens nothing: "Re-run failed jobs" finishes the release and then runs release-please.
6. Once the Release workflow completes, the Pages workflow (`.github/workflows/pages.yml`) redeploys the site root from the newest release tag, with its links to repository files at that tag; `/next/` stays on `main`.

## Release App

The job `release-please` opens the release pull request with a token of the release GitHub App when the variable `RELEASE_APP_CLIENT_ID` (organization or repository) holds the App's client ID; without it the job uses `GITHUB_TOKEN`. The job reads the App's private key, the secret `RELEASE_APP_PRIVATE_KEY`, from the environment `release`, which only runs on `main`. One-time setup by an admin:

1. Settings, Environments: create the environment `release`, set its deployment branches to the branch `main` only, and add no required reviewers.
2. Add the secret `RELEASE_APP_PRIVATE_KEY`, the App's private key, to that environment.
3. Delete the repository secret `RELEASE_APP_PRIVATE_KEY`, and the organization secret of that name or this repository's access to it. An environment secret takes precedence over them but does not hide them: while they exist, every workflow run, including one of a branch that changes its workflow files, can read the key.

## npm

The job `npm` publishes `@cedarloom/cli` at the release's version with trusted publishing: npm trades the job's OIDC token (`id-token: write`) for a short-lived token, and `npm publish --provenance` links the package to the workflow run that built it. No npm token is stored anywhere. The publish runs the package's `prepack`, which builds `cli/src/*.mts` to plain JavaScript in `cli/dist/`: Node.js runs no TypeScript inside `node_modules`, where a global install lands. A version that is on npm already is skipped, so a rerun goes on. The `cli` job of `checks.yml` packs, installs and runs the package on every pull request.

One-time setup by the package owner on npmjs.com, before the first release that publishes from this repository: in the settings of `@cedarloom/cli`, add a trusted publisher of type GitHub Actions with the organization `CedarLoom`, the repository `cedarloom` and the workflow `release.yml`, and no environment. Until then the job `npm` fails; rerun it once the publisher is set.
