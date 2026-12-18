# Releasing

A release ships the plugin, the `cedarloom` command (`cli/`), which goes to npm as `@cedarloom/cli`, and the app (`app/`), which goes to npm as `@cedarloom/app`, all at one version. No workflow merges the release pull request or enables auto-merge on it: the owner merges it on GitHub. The owner's part in short: [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle#release).

## Branches and commits

- Pull requests target `main` and are squash-merged. The title is a Conventional Commit (`.github/workflows/pr-title.yml`) and becomes the changelog line.
- `refactor`, `test`, `build`, `ci`, `chore` and `style` release nothing, nor does a commit that changes only `site/` (`exclude-paths`); `docs` and `revert` reach the changelog too (the shared `changelog-sections`). Below 1.0, `feat` and breaking changes raise the minor version, `fix`, `perf`, `revert` and `docs` the patch. A `release-as` on the package in `release-please-config.json` sets the next version instead, and comes out after the release it names.
- The branch `stable` points at the latest release: users add the marketplace at it.

## Release flow

1. On every push to `main`, after the job `release`, release-please (`.github/workflows/release.yml`, `release-please-config.json`, `.release-please-manifest.json`) keeps one release pull request open, titled `chore(main): release cedarloom v<x.y.z>`, with the new version and changelog.
   - The same job then sets the CLI's JSON contract version in the release pull request: `.github/scripts/contract-bump.mjs --derive --write` takes one step from `cli/contract/contract.json` at the last release tag, by the schema changes on `main` since ([JSON contract](../cli/README.md#json-contract)), and commits it through the contents API, signed, to release-please's branch when it differs. release-please rewrites that branch when the release notes change, which puts the old version back, so each run writes it again; the release pull request's title check fails while it holds another version.
   - One package, the repository root with the component `cedarloom`, owns the version of the plugin, of the `cedarloom` command, of the app's packages and of the private `@cedarloom/design-tokens` package: release-please sets it in `plugins/cedarloom/.claude-plugin/plugin.json`, `plugins/cedarloom/.codex-plugin/plugin.json`, `plugins/cedarloom/.antigravity-plugin/plugin.json`, `cli/package.json`, the `package.json` of each package under `app/packages/` and `brand/package.json` (`extra-files`).
   - The changes go to the root `CHANGELOG.md`; `plugins/cedarloom/CHANGELOG.md` holds the plugin's changelog up to 0.13.0.
2. The owner merges the release pull request on GitHub ([guard](plugins/github.md#guard)) once the last `Checks` run on `main` passed: the job `release` waits for no check.
3. The job `release` creates one Release (marked latest) on the new tag `v<x.y.z>` with the version's section of `CHANGELOG.md`, moves `stable` to the tagged commit and labels the release pull request `autorelease: tagged`. The job `finish` names the Release `cedarloom v<x.y.z>` and rewrites its notes as one flat list with the shared `finish-release` action of LandinHaus/workflows ([release process](https://github.com/LandinHaus/handbook/blob/main/docs/decisions/0020-release-process.md)). release-please then opens the next release pull request from the commits after the new tag.
4. The job `brand-pack` attaches the packed `@cedarloom/design-tokens` to the Release as `cedarloom-design-tokens-<x.y.z>.tgz` ([brand](../brand/README.md#package)). The jobs `npm` and `app-npm` then publish `cli/` and the app of the tagged commit to npm ([npm](#npm)), and `app-smoke` runs the published app from the registry on Linux and Windows.
5. A failed step moves nothing after it, and a rerun of the job skips the steps an earlier run did. Until the label changes, release-please opens nothing: "Re-run failed jobs" finishes the release and then runs release-please.
6. Once the Release workflow completes, the Pages workflow (`.github/workflows/pages.yml`) redeploys the site root from the newest release tag, with its links to repository files at that tag; `/next/` stays on `main`.

## Release App

The job `release-please` opens the release pull request with a token of the release GitHub App when the variable `RELEASE_APP_CLIENT_ID` (organization or repository) holds the App's client ID; without it the job uses `GITHUB_TOKEN`. The job reads the App's private key, the secret `RELEASE_APP_PRIVATE_KEY`, from the environment `release`, which only runs on `main`. One-time setup by an admin:

1. Settings, Environments: create the environment `release`, set its deployment branches to the branch `main` only, and add no required reviewers.
2. Add the secret `RELEASE_APP_PRIVATE_KEY`, the App's private key, to that environment.
3. Delete the repository secret `RELEASE_APP_PRIVATE_KEY`, and the organization secret of that name or this repository's access to it. An environment secret takes precedence over them but does not hide them: while they exist, every workflow run, including one of a branch that changes its workflow files, can read the key.

## npm

The job `npm` publishes `@cedarloom/cli` at the release's version with trusted publishing: npm trades the job's OIDC token (`id-token: write`) for a short-lived token, and `npm publish --provenance` links the package to the workflow run that built it. No npm token is stored anywhere. The job installs the root `package.json` with pnpm; the publish then runs the package's `prepack`, which builds `cli/src/*.mts` to plain JavaScript in `cli/dist/`: Node.js runs no TypeScript inside `node_modules`, where a global install lands. A version that is on npm already is skipped, so a rerun goes on. The `cli` job of `checks.yml` packs, installs and runs the package on every pull request.

One-time setup by the package owner on npmjs.com, before the first release that publishes from this repository: in the settings of `@cedarloom/cli`, add a trusted publisher of type GitHub Actions with the organization `CedarLoom`, the repository `cedarloom` and the workflow `release.yml`, and no environment. Until then the job `npm` fails; rerun it once the publisher is set.

### The app

The job `app-pack` builds the app without the publish token (`pnpm --dir app run build`: the UI, then the server bundle that inlines the private `core` and `use-cases` packages and holds the UI in `dist/ui`) and packs `app/packages/app` with `pnpm pack`, which writes the catalog versions into the packed manifest. The job `app-npm` holds the publish token and runs no build: in the environment `npm`, it publishes that tarball by trusted publishing with `npm publish --provenance`. `core`, `ui` and `use-cases` stay private, so the published package depends on no other CedarLoom package. `@cedarloom/app` declares `MIT AND OFL-1.1`, since its UI bundles the Albert Sans fonts of `brand/fonts`, and ships their `OFL.txt`. The job `app-smoke` waits up to 10 minutes until npm lists the version, then runs `npx @cedarloom/app@<version> --version` on Linux and Windows. On the release pull request, `app-platforms` of `checks.yml` runs the app's typecheck, tests and packed tarball on Windows.

A failed `app-npm` or `app-smoke` is repeated with "Re-run failed jobs" on the run of the release merge. When a rerun cannot help, the next `fix:` release publishes; deprecate a broken published version with `npm deprecate`, never unpublish it.

One-time setup by the package owner on npmjs.com: in the settings of `@cedarloom/app`, add a trusted publisher of type GitHub Actions with the organization `CedarLoom`, the repository `cedarloom`, the workflow `release.yml` and the environment `npm`, and set publishing access to "Require two-factor authentication and disallow tokens". On GitHub, create the environment `npm` with the deployment branch `main` only and no required reviewer, so a workflow pushed on another branch cannot publish. npm checks that `repository.url` in the published `package.json` names this repository.
