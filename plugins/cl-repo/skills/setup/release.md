# Releases

A release needs nothing but the merge of the release pull request: CI tags, creates the GitHub Release, attaches its assets, publishes to npm and deploys Pages, with no npm login, token, one-time password, gate variable or local script. Propose each part the repository lacks as an item of the plan. Workflow files and repository settings are the owner's: list each setting the plan needs as one owner step with its settings link.

## Release workflow

- release-please opens the release pull request with the release GitHub App token (variable `RELEASE_APP_CLIENT_ID`, secret `RELEASE_APP_PRIVATE_KEY` in an environment `release` limited to the default branch), so its checks start without approval and its `release: published` event starts other workflows.
- Assets are built and attached in the run of the release merge, from the tag, never by a local script.
- No repository variable switches publishing on: a release that skips its publish job is a release on GitHub but not on npm.
- A `release-as` in `release-please-config.json` is removed right after its release pull request merges, or release-please proposes that version again ([release-please manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)).

## npm

npm trusted publishing (OIDC) with provenance ([npm: trusted publishers](https://docs.npmjs.com/trusted-publishers)):

- A job `publish` in an environment `npm` limited to the default branch, with `id-token: write` and `contents: read`. It checks out nothing and publishes tarballs another job packed, with npm 11.5.1 or later: `npm publish <tarball> --provenance --access public --ignore-scripts`, skipping a version `npm view` finds, so a rerun continues.
- Before its first publish step, the step in [release-preflight.yml](release-preflight.yml), with `TARBALLS` set to the tarball folder: every package must accept the run's OIDC token, so a missing or expired trusted publisher stops the run with nothing published.
- In CI on every pull request: [release-guard.sh](release-guard.sh), copied to `.github/scripts/`, with `DOC` (the release docs) and `HEAD_REF: ${{ github.head_ref }}` in its `env`. It fails while a public package is not on npm or a `release-as` is already released.
- `repository.url` of each published `package.json` names the repository exactly; provenance needs a public repository ([npm: provenance](https://docs.npmjs.com/generating-provenance-statements)).

Owner steps for each new package, once. npm adds a trusted publisher only to a package that exists ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), and a trusted publisher expires unless a publish uses it within 2 days:

1. Create the name: one `npm stage publish` of a `0.0.0` placeholder from the maintainer's account ([npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage)). npm has no web form for this.
2. On `https://www.npmjs.com/package/<name>/access`: the trusted publisher (GitHub Actions, organization, repository, workflow `release.yml`, environment `npm`, allowed actions `npm publish`) and "Require two-factor authentication and disallow tokens", which is not the default for a new package ([npm: 2FA for publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)).
3. Merge the release pull request within 2 days.

## Pages

A Pages workflow that runs on `release: published` runs on the tag, so the `github-pages` environment allows each tag pattern besides the default branch (`v*`, or `<component>-v*` per component); without the pattern the deployment is refused ([GitHub: deployment branches and tags](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment#deployment-branches-and-tags)). Owner step: `https://github.com/<owner>/<repo>/settings/environments`, `github-pages`, add the tag rule. A Pages workflow that deploys only on pushes to the default branch needs none.
