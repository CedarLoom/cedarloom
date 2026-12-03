# Releases

A release needs nothing but the merge of the release pull request: CI tags, creates the GitHub Release, attaches its assets, publishes to npm and deploys Pages. Each section applies only to a channel the repository already uses (npm packages, Pages from a release).

A repository that already releases with another tool (semantic-release, Changesets, a release script): ask, recommending the first: keep that tool, and the setup writes none of this file's changes, or switch to release-please, which replaces that tool's workflow and config in the same plan.

The agent writes the workflow and config changes as plan items after approval; the owner merges that pull request. Every repository, environment and npm setting is one owner step with its settings link. Owner steps are listed in the plan and the report and never run by the agent: no `npm publish` or `npm stage publish`, no variable, secret, environment or npm setting change. The owner merges the release pull request; the agent never merges it, enables auto-merge on it or adds a workflow that does.

## Release workflow

The release workflow is `.github/workflows/release.yml`. Every action in it is pinned to a full commit SHA with its version as a comment.

- release-please opens the release pull request with the token of the release GitHub App, so its checks start without approval and its `release: published` event starts other workflows. The App is installed on the repository with contents, issues and pull requests write (owner step, on the App's installation page). Its variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` live in an environment `release` limited to the default branch (owner step: `https://github.com/<owner>/<repo>/settings/environments`), and the job `release-please` sets `environment: release`, or it cannot read them and its token step fails, since the action requires `private-key`. Environments need a public repository or a paid plan; in a private repository on GitHub Free the owner decides the credential path before the setup writes the workflow. No repository or organization secret of that name exists, because every workflow run could read it: deleting one that does is an owner step.
- Assets are built and attached in the run of the release merge, from the tag, never by a local script.
- No repository variable switches publishing on: a release that skips its publish job is a release on GitHub but not on npm.
- A `release-as` in `release-please-config.json` is removed right after its release pull request merges, or release-please proposes that version again ([release-please manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)).

## npm

A job `publish` in `release.yml` calls the reusable workflow `publish-npm.yml` of LandinHaus/workflows after release-please created a release. For a root package, expose the action outputs on the `release-please` job and call it as follows (the action step has id `release`):

```yaml
  release-please:
    outputs:
      releases_created: ${{ steps.release.outputs.releases_created }}
      tag_name: ${{ steps.release.outputs.tag_name }}
    # Existing release-please job steps, including the action with id: release

  publish:
    needs: release-please
    if: ${{ needs.release-please.outputs.releases_created == 'true' }}
    permissions:
      contents: read
      id-token: write
    uses: LandinHaus/workflows/.github/workflows/publish-npm.yml@dc5f67442d1fa092d218a07a79ddfe6df852c94c # v0.2.0
    with:
      tag: ${{ needs.release-please.outputs.tag_name }}
      # build-command: <command> # Include when packages need a build; the workflow runs no lifecycle scripts (install, prepare, prepack, prepublishOnly), so every build step goes here
```

For a pnpm workspace, expose one `tag` output instead of `tag_name` that falls back across the paths, `${{ steps.release.outputs['<path>--tag_name'] || steps.release.outputs['<other path>--tag_name'] }}` (a released root path `.` is `steps.release.outputs.tag_name`), so it is never empty when `releases_created` is `true`, and pass it as `tag`. Pass `build-command` where packages need a build, and `node-version` where they need a later Node.js than the default 24 (an earlier one ships an npm older than 11.5.1, which trusted publishing needs, and the job fails).

The setup pins the latest release of LandinHaus/workflows that holds `publish-npm.yml`, which may be newer than the pin above: its commit (`gh api repos/LandinHaus/workflows/commits/vX.Y.Z --jq .sha`) with its version as the comment. Check that release's `workflow_call` inputs before writing the call. The owner merges no release pull request before the call is in place, because a release created without it is not published and the `releases_created` gate does not see it again. The workflow publishes with provenance through npm trusted publishing and skips versions already on npm, so a re-run of the failed job continues. It installs from `pnpm-lock.yaml` (and publishes every workspace package with `pnpm publish -r`) or from `package-lock.json` (and publishes only the root package), both at the repository root, so a package below the root outside a pnpm workspace, npm workspaces, a `yarn.lock` alone, a restricted package (it always publishes with `--access public`) and a private repository (it always publishes with `--provenance`) are not covered: for such a repository the owner picks another publishing path and the setup writes no call. With `pnpm-lock.yaml`, the root `package.json` declares pnpm in `packageManager` (or `devEngines.packageManager`) before the call is written, because the workflow sets up pnpm without a version ([pnpm/action-setup](https://github.com/pnpm/action-setup#version)) and checks out the release tag, so no later fix rescues a release made without it. The call runs in the run that created the release, because the provenance names that run's commit: when release-please fails after it created the release, nothing publishes that tag, and the next release is the way out.

`repository.url` of each published `package.json` names the repository exactly; provenance needs a public repository ([npm: provenance](https://docs.npmjs.com/generating-provenance-statements)).

Owner steps for each new package. npm adds a trusted publisher only to a package that exists ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a trusted publisher expires unless its first publish happens within 2 days ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)):

1. Create the name: with an npm that has the `stage` command (`npm stage --help` shows it), one `npm stage publish` of a `0.0.0` placeholder from the maintainer's account ([npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)). npm has no web form for this.
2. Right before the release, not when the package's pull request opens, on `https://www.npmjs.com/package/<name>/access`: the trusted publisher (GitHub Actions, organization, repository, workflow `release.yml` (the file that calls `publish-npm.yml`), environment empty, allowed actions `npm publish`) and "Require two-factor authentication and disallow tokens", which is not the default for a new package ([npm: 2FA for publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)).
3. Merge the release pull request within 2 days. A publish that fails because the trusted publisher is missing: set it and re-run the failed job. One that expired can no longer be used or edited: delete it, add it again and re-run.

## Pages

A Pages workflow that runs on `release: published` runs on the tag, so the `github-pages` environment allows each tag pattern besides the default branch (`v*`, or `<component>-v*` per component); without the pattern the deployment is refused ([GitHub: deployment branches and tags](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags)). Owner step: `https://github.com/<owner>/<repo>/settings/environments`, `github-pages`, add the tag rule. A Pages workflow that deploys only on pushes to the default branch needs none.
