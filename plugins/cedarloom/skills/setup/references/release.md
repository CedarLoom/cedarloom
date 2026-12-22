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

Where the repository publishes several packages to npm independently, each with its own version, say so: one root package gives them one version and one tag. Offer per-package releases instead: one release-please package per path, each with its `component`, its tag `<component>-v<version>` and a `CHANGELOG.md` in its folder; release-please then creates each Release itself.

## Release workflow

The release workflow is `.github/workflows/release.yml`, in the shape of [CedarLoom's](https://github.com/CedarLoom/cedarloom/blob/main/.github/workflows/release.yml), without its jobs `plugin-bundle` and `plugin-ref`, which write the generated plugin ref and move `stable` for a repository whose plugin imports pinned packages. Every action in it is pinned to a full commit SHA with its version as a comment.

- The job `release`, on the push of the release merge (a merged pull request of the commit with the label `autorelease: pending`), creates the tag `<tag>` on that commit and the Release `<Product> v<version>`, marked latest, from the manifest's version with that version's `CHANGELOG.md` section, then swaps the label for `autorelease: tagged`. Each step skips what an earlier run did, so a rerun continues. The job creates the tag and the Release with the App's token, which asks for contents and workflows write (`permission-workflows: write`), and sets `environment: release` to read it: once the default branch has changed a file under `.github/workflows/` after the release commit, GitHub [refuses them](https://docs.github.com/en/rest/releases/releases#create-a-release) without that permission, which `GITHUB_TOKEN` cannot hold. Per-package releases leave this job out, and the token of the job `release-please`, which then creates each Release, asks for workflows write.
- The job `release-please` runs release-please with `skip-github-release: true` after the job `release` (`needs: release`, `if: ${{ !cancelled() }}`), so on the release merge it finds the new tag and opens the next release pull request. Per-package releases drop `skip-github-release` and `needs`. A repository that merges several times a day runs this job only once a day and by hand (`schedule`, `workflow_dispatch` and `if: github.event_name != 'push'`), as CedarLoom's does. There the owner runs the workflow by hand before merging the release pull request and waits for its checks, so it lists every change on the default branch.
- release-please opens the release pull request with the token of the release GitHub App, so its checks start without approval. The App is installed on the repository with contents, issues, pull requests and workflows write (owner step, on the App's installation page). Its variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` live in an environment `release` limited to the default branch (owner step: `https://github.com/<owner>/<repo>/settings/environments`), and the job `release-please` sets `environment: release`, or it cannot read them and its token step fails, since the action requires `private-key`. Environments need a public repository or a paid plan; in a private repository on GitHub Free the owner decides the credential path before the setup writes the workflow. No repository or organization secret of that name exists, because every workflow run could read it: deleting one that does is an owner step.
- Assets are built and attached in the run of the release merge, from the tag, never by a local script.
- No repository variable switches publishing on: a release that skips its publish job is a release on GitHub but not on npm.
- A `release-as` in `release-please-config.json` is removed right after its release pull request merges, or release-please proposes that version again ([release-please manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)).

## npm

A job `publish` in `release.yml` calls the reusable workflow `publish-npm.yml` of LandinHaus/workflows once a Release exists. With one root package, the job `release` exposes the tag it released, empty when it released none, as its output `tag`:

```yaml
  publish:
    needs: release
    if: ${{ needs.release.outputs.tag != '' }}
    permissions:
      contents: read
      id-token: write
    uses: LandinHaus/workflows/.github/workflows/publish-npm.yml@dc5f67442d1fa092d218a07a79ddfe6df852c94c # v0.2.0
    with:
      tag: ${{ needs.release.outputs.tag }}
      # build-command: <command> # Include when packages need a build; the workflow runs no lifecycle scripts (install, prepare, prepack, prepublishOnly), so every build step goes here
```

With per-package releases (in a pnpm workspace only), `publish` needs `release-please`, runs when its output `releases_created` is `'true'`, and calls the workflow once: all tags of a release are on one commit, where `pnpm publish -r` publishes each package not yet on npm. That job's output `tag` (step id `release`) is any released tag, `${{ steps.release.outputs['<path>--tag_name'] || steps.release.outputs['<other path>--tag_name'] }}` (a released root path `.` is `steps.release.outputs.tag_name`). Workspace packages outside `release-please-config.json` are `"private": true`, or a release publishes them too. Pass `build-command` where packages need a build, and `node-version` where they need a later Node.js than the default 24 (an earlier one ships an npm too old for trusted publishing).

The setup pins the latest release of LandinHaus/workflows that holds `publish-npm.yml`, which may be newer than the pin above: read that tag's commit SHA from the repository provider and add its version as the comment. Check that release's `workflow_call` inputs before writing the call. The owner merges no release pull request before the call is in place, because a release created without it is not published and the gate does not see it again. The workflow publishes with provenance through npm trusted publishing and skips versions already on npm, so a re-run of the failed job continues. It installs from `pnpm-lock.yaml` (and publishes every workspace package with `pnpm publish -r`) or from `package-lock.json` (and publishes only the root package), both at the repository root, so a package below the root outside a pnpm workspace, npm workspaces, a `yarn.lock` alone, a restricted package (it always publishes with `--access public`) and a private repository (it always publishes with `--provenance`) are not covered: for such a repository the owner picks another publishing path and the setup writes no call. With `pnpm-lock.yaml`, the root `package.json` declares pnpm in `packageManager` (or `devEngines.packageManager`) before the call is written, because the workflow sets up pnpm without a version ([pnpm/action-setup](https://github.com/pnpm/action-setup#version)) and checks out the release tag, so no later fix rescues a release made without it. The call runs in the run that created the release, because the provenance names that run's commit: when the job fails after it created the release, nothing publishes that tag, and the next release is the way out.

`repository.url` of each published `package.json` names the repository exactly; provenance needs a public repository ([npm: provenance](https://docs.npmjs.com/generating-provenance-statements)).

Owner steps for each new package. npm adds a trusted publisher only to a package that exists ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a trusted publisher expires unless its first publish happens within 2 days ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)):

1. Create the name: with an npm that has the `stage` command (`npm stage --help` shows it), one `npm stage publish` of a `0.0.0` placeholder from the maintainer's account ([npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)). npm has no web form for this.
2. Right before the release, not when the package's pull request opens, on `https://www.npmjs.com/package/<name>/access`: the trusted publisher (GitHub Actions, organization, repository, workflow `release.yml` (the file that calls `publish-npm.yml`), environment empty, allowed actions `npm publish`) and "Require two-factor authentication and disallow tokens", which is not the default for a new package ([npm: 2FA for publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)).
3. Merge the release pull request within 2 days. A publish that fails because the trusted publisher is missing: set it and re-run the failed job. One that expired can no longer be used or edited: delete it, add it again and re-run.

## Pages

A Pages workflow that runs on `release: published` runs on the tag, so the `github-pages` environment allows each tag pattern besides the default branch (the pattern of `<tag>` with `*` for the version, such as `<product>-v*` or `v*`, or `<component>-v*` per package); without the pattern the deployment is refused ([GitHub: deployment branches and tags](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags)). Owner step: `https://github.com/<owner>/<repo>/settings/environments`, `github-pages`, add the tag rule. A Pages workflow that deploys only on pushes to the default branch needs none.
