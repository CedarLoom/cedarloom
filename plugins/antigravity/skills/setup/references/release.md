# Releases

Contents: [config](#release-config), [workflow](#release-workflow), [npm](#npm), [Pages](#pages).

A release needs only the merge of the release pull request: CI tags, creates the GitHub Release, attaches its assets, publishes to npm and deploys Pages. Each section applies only to a channel the repository already uses. The whole file is one offer, accepted or declined.

A repository that already releases with another tool (semantic-release, Changesets, a release script): ask, recommending the first: keep that tool, and the setup writes none of this file's changes, or switch to release-please, which replaces that tool's workflow and config in the same plan.

The agent writes the workflow and config changes as plan items after approval; the owner merges that pull request. Every repository, environment and npm setting is one owner step with its settings link. Owner steps are listed in the plan and report, never run by the agent: no `npm publish` or `npm stage publish`, no variable, secret, environment or npm setting change. The owner merges the release pull request; the agent never merges it, enables auto-merge on it or adds a workflow that does.

## Release config

One release-please package at the repository root: one version, one tag `<tag>` and one GitHub Release `<Product> v<version>` per version, and one `CHANGELOG.md` at the root. `<Product>` is the product's name, `<product>` a Git-safe slug of it: lower case, each run of other characters than letters and digits one `-` (`My Product` becomes `my-product`). `<tag>` is `<product>-v<version>`. `release-please-config.json`:

```json
{
  "$schema": "https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json",
  "packages": {
    ".": { "release-type": "<type>", "component": "<product>", "include-component-in-tag": true }
  }
}
```

`<type>` is the stack's [release type](https://github.com/googleapis/release-please#release-types-supported) (`node`, `python`, `rust`; `simple` for none). Other files that hold the version go into the package's `extra-files`. `.release-please-manifest.json` is `{".": "<version>"}` with the last released version, else `0.0.0`. A repository already on release-please keeps its packages and tag format, since release-please finds the last release by its tag: there `<tag>` is the tag its config gives, `v<version>` where `include-component-in-tag` is `false` or no `component` is set.

Where the repository publishes several packages to npm independently, each with its own version, say so: one root package gives them one version and one tag. Offer per-package releases instead: one release-please package per path, each with its `component`, its tag `<component>-v<version>` and a `CHANGELOG.md` in its folder; release-please then creates each Release itself. The [npm](#npm) jobs do not cover several packages: say so with the offer, and the owner names their publishing path before accepting it.

## Release workflow

The release workflow is `.github/workflows/release.yml`, in the shape of [CedarLoom's](https://github.com/CedarLoom/cedarloom/blob/main/.github/workflows/release.yml), without its jobs `plugin-bundle` and `plugin-ref`, which write the generated plugin ref and move `stable` for a repository whose plugin imports pinned packages. Every action in it is pinned to a full commit SHA with its version as a comment.

- The job `release` takes the merged release pull request into the default branch labeled `autorelease: pending`, merged as the run's commit or before it (a merge queue can push several at once). It tags that commit `<tag>`, creates the Release `<Product> v<version>`, marked latest, from that commit's version and `CHANGELOG.md` section, and swaps the label for `autorelease: tagged`. A rerun skips what is done, also after the swap; a push that changes the manifest and releases nothing fails. Both use the App's token with contents and workflows write (`permission-workflows: write`), read through `environment: release`: once a file under `.github/workflows/` changed on the default branch after the release commit, GitHub [refuses them](https://docs.github.com/en/rest/releases/releases#create-a-release) without it, and `GITHUB_TOKEN` cannot hold it. Per-package releases leave this job out; the job `release-please` then creates each Release, its token asking for workflows write.
- The job `release-please` runs release-please with `skip-github-release: true` after the job `release` (`needs: release`, `if: ${{ !cancelled() }}`), so on the release merge it finds the new tag and opens the next release pull request. Per-package releases drop `skip-github-release` and `needs`. A repository that merges several times a day runs this job only once a day and by hand (`schedule`, `workflow_dispatch` and `if: github.event_name != 'push'`), as CedarLoom's does. There the owner runs the workflow by hand before merging the release pull request and waits for its checks, so it lists every change on the default branch.
- release-please opens the release pull request with the token of the release GitHub App, so its checks start without approval. The App is installed on the repository with contents, issues, pull requests and workflows write (owner step, on the App's installation page). Its variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` live in an environment `release` limited to the default branch (owner step: `https://github.com/<owner>/<repo>/settings/environments`), and the job `release-please` sets `environment: release`, or it cannot read them and its token step fails, since the action requires `private-key`. Environments need a public repository or a paid plan; in a private repository on GitHub Free the owner decides the credential path before the setup writes the workflow. No repository or organization secret of that name exists, because every workflow run could read it: deleting one that does is an owner step.
- Assets are built and attached in the run of the release merge, from the tag, never by a local script.
- No repository variable switches publishing on: a release that skips its publish job is a release on GitHub but not on npm.
- A `release-as` in `release-please-config.json` is removed right after its release pull request merges, or release-please proposes that version again ([release-please manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)).

## npm

Copy the jobs `pack` and `publish` of [npm-publish.yml](../assets/npm-publish.yml) into `release.yml` and change only this:

- Delete the lines marked for the package manager the repository does not use, and the marks `(npm only)` or `(pnpm only)` on the others.
- Replace `<build command>`. The install runs no lifecycle scripts and packing runs only `prepack`, `prepare` and `postpack`, so every other build step, `prepublishOnly` included, goes here; delete the line when none is left.
- Replace `<package name>` with the `name` of the root `package.json`.
- Raise `node-version` of the job `pack` where the build needs a later Node.js.

The job `release` exposes the tag it released, empty when it released none, as its output `tag`. The job `pack` builds without the permission to publish; the job `publish` holds it, builds nothing and publishes the packed tarball with provenance through npm trusted publishing. It skips a version already on npm, so a re-run of the failed job continues.

The jobs publish one public package at the repository root, with its `package-lock.json` or `pnpm-lock.yaml` beside it, also where `pnpm-workspace.yaml` only holds settings. Several packages are not covered yet, nor are a package below the root, a `yarn.lock` alone, a restricted package (the job always publishes with `--access public`), a prerelease or a version below the newest (npm refuses both without a dist-tag) and a private repository (it always publishes with `--provenance`): there the setup writes no publish job, and the owner keeps the current publishing path or writes a job from [npm's example](https://docs.npmjs.com/trusted-publishers).

With `pnpm-lock.yaml`, the root `package.json` declares pnpm in `packageManager` (or `devEngines.packageManager`) before the jobs are written, because the job sets up pnpm without a version ([pnpm/action-setup](https://github.com/pnpm/action-setup#version)) and checks out the release tag, so no later fix rescues a release made without it. The owner merges no release pull request before the jobs are in place, because a release created without them is not published and the gate does not see it again. They run in the run that created the release, because the provenance names that run's commit: when the job `release` fails after it created the release, nothing publishes that tag, and the next release is the way out.

`repository.url` of the published `package.json` names the repository exactly; provenance needs a public repository ([npm: provenance](https://docs.npmjs.com/generating-provenance-statements)). Its `publishConfig` sets no npm option but `access`, `provenance`, `registry` and `tag`: the job `publish` refuses others, such as a proxy.

Owner step, once: the environment `npm`, limited to the default branch, or a workflow on any branch could publish (`https://github.com/<owner>/<repo>/settings/environments`).

Owner steps for each package, from step 2 where it is on npm already. npm adds a trusted publisher only to a package that exists ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a trusted publisher expires unless its first publish happens within 2 days ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)):

1. Create the name: with an npm that has the `stage` command (`npm stage --help` shows it), one `npm stage publish` of a `0.0.0` placeholder from the maintainer's account ([npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)). npm has no web form for this.
2. Right before the release, not when the package's pull request opens, on `https://www.npmjs.com/package/<name>/access`: the trusted publisher (GitHub Actions, organization, repository, workflow `release.yml`, environment `npm`, allowed actions `npm publish`), in place of one without the environment, which would let other branches publish, and "Require two-factor authentication and disallow tokens", which is not the default for a new package ([npm: 2FA for publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)).
3. Merge the release pull request within 2 days. A publish that fails because the trusted publisher is missing: set it and re-run the failed job. One that expired can no longer be used or edited: delete it, add it again and re-run.

## Pages

A Pages workflow that runs on `release: published` runs on the tag, so the `github-pages` environment allows each tag pattern besides the default branch (the pattern of `<tag>` with `*` for the version, such as `<product>-v*` or `v*`, or `<component>-v*` per package); without the pattern the deployment is refused ([GitHub: deployment branches and tags](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags)). Owner step: `https://github.com/<owner>/<repo>/settings/environments`, `github-pages`, add the tag rule. A Pages workflow that deploys only on pushes to the default branch needs none.
