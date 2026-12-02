# Releases

A release needs nothing but the merge of the release pull request: CI tags, creates the GitHub Release, attaches its assets, publishes to npm and deploys Pages. Each section applies only to a channel the repository already uses (npm packages, Pages from a release).

The agent writes the workflow and config changes as plan items after approval; the owner merges that pull request. Every repository, environment and npm setting is one owner step with its settings link. Owner steps are listed in the plan and the report and never run by the agent: no `npm publish` or `npm stage publish`, no variable, secret, environment or npm setting change. The owner merges the release pull request; the agent never merges it, enables auto-merge on it or adds a workflow that does.

## Release workflow

The release workflow is `.github/workflows/release.yml`. Every action in it is pinned to a full commit SHA with its version as a comment.

- release-please opens the release pull request with the token of the release GitHub App, so its checks start without approval and its `release: published` event starts other workflows. The App is installed on the repository with contents, issues and pull requests write (owner step, on the App's installation page). Its variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY` live in an environment `release` limited to the default branch (owner step: `https://github.com/<owner>/<repo>/settings/environments`), and the job `release-please` sets `environment: release`, or it cannot read them and falls back to `github.token`. No repository or organization secret of that name exists, because every workflow run could read it.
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
    uses: LandinHaus/workflows/.github/workflows/publish-npm.yml@<release-sha> # <version>
    with:
      tag: ${{ needs.release-please.outputs.tag_name }}
      # build-command: <command> # Include when packages need a build
```

For a monorepo, expose each `<path>--tag_name` output and pass the tag of any path released in that run, using fallbacks across the paths so `tag` is never empty when `releases_created` is `true`. The inputs are `tag` and, where packages need a build, `build-command`.

The setup replaces `<release-sha> # <version>` with the commit and version of the latest release of LandinHaus/workflows that holds `publish-npm.yml` (`gh api repos/LandinHaus/workflows/commits/vX.Y.Z --jq .sha`; the release must list it, or the call fails the whole run). Check that release's `workflow_call` inputs before writing the call. Without such a release the setup writes no call and the report names the missing release; the owner merges no release pull request before the call is in place, because a release created without it is not published and the `releases_created` gate does not see it again. The workflow publishes with provenance through npm trusted publishing and skips versions already on npm, so a re-run continues.

`repository.url` of each published `package.json` names the repository exactly; provenance needs a public repository ([npm: provenance](https://docs.npmjs.com/generating-provenance-statements)).

Owner steps for each new package. npm adds a trusted publisher only to a package that exists ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a trusted publisher expires unless its first publish happens within 2 days ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)):

1. Create the name: one `npm stage publish` of a `0.0.0` placeholder from the maintainer's account ([npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)). npm has no web form for this.
2. Right before the release, not when the package's pull request opens, on `https://www.npmjs.com/package/<name>/access`: the trusted publisher (GitHub Actions, organization, repository, workflow `release.yml`, environment empty, allowed actions `npm publish`) and "Require two-factor authentication and disallow tokens", which is not the default for a new package ([npm: 2FA for publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)).
3. Merge the release pull request within 2 days. A publish that fails because the trusted publisher is missing: set it and re-run the failed job. One that expired can no longer be used or edited: delete it, add it again and re-run.

## Pages

A Pages workflow that runs on `release: published` runs on the tag, so the `github-pages` environment allows each tag pattern besides the default branch (`v*`, or `<component>-v*` per component); without the pattern the deployment is refused ([GitHub: deployment branches and tags](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment#deployment-branches-and-tags)). Owner step: `https://github.com/<owner>/<repo>/settings/environments`, `github-pages`, add the tag rule. A Pages workflow that deploys only on pushes to the default branch needs none.
