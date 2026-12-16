# Providers

A provider is one interchangeable integration of one capability: the agent CLI a worker runs, the tool that hosts its session, its sandbox, the Git host, the issue tracker and where notifications go ([decision 0009](../decisions/0009-providers-by-capability.md)). This page lists the providers of each capability, which of them are supported or experimental, and how to pick the Git host and the issue tracker of a repository.

## Support

A supported provider runs in CedarLoom's own tests and on real accounts. An experimental one keeps its contract against responses recorded from the vendor's documentation, never against a live account: `cedarloom config show`, `cedarloom doctor` and `cedarloom setup` mark it `(experimental)`, and the watcher logs it once per repository ([Config](../watcher/config.md#keys)).

Repository providers (branches, pull requests, checks and merges) and issue providers (issues, their labels, comments and blockers):

| Provider | Status | Repository | Issues | Self-hosted |
|---|---|---|---|---|
| GitHub | supported | `github` | `github` | GitHub Enterprise Server through gh's `GH_HOST`; the watcher's links still name github.com |
| [GitLab](#gitlab) | experimental | `gitlab` | none | GitLab Self-Managed and Dedicated through `GITLAB_HOST` |

The watcher starts and continues no worker in a repository whose repository or issue provider the guard does not cover ([guard](../plugins/github.md#guard)).

The other capabilities:

| Capability | Providers | Configured by |
|---|---|---|
| agent | `claude`, `codex`, `antigravity`; `opencode` for interactive sessions only | `agents` and the model roles ([Model map](../plugins/index.md#model-map)) |
| session | `plain`, `terminal`, `orca` or a command of your own | `session` ([Session providers](session.md)) |
| sandbox | `none`, `srt` | `sandbox` ([Sandbox](sandbox.md)) |
| notify | `desktop`, `ntfy`, `command` | `notify` ([Config](../watcher/config.md#keys)) |

## Pick the Git host and the tracker

The user config's `providers` key picks the repository provider and the issue provider; a repository's own entry in its `repos` section overrides it field by field. A project config (`cedarloom.json`) cannot set it, as it picks the host the watcher merges on and the tracker whose labels it trusts.

```json
{
  "providers": { "repository": "github", "issues": "github" },
  "repos": {
    "acme/site": { "providers": { "issues": "github" } }
  }
}
```

`cedarloom config set --scope local providers.issues github`, run in the clone, writes the repository's entry. Without the key both are `github`.

## GitLab

The `gitlab` repository provider reads and merges merge requests through [`glab`](https://docs.gitlab.com/cli/), GitLab's CLI, as `glab api` calls.

1. Install `glab` and log in as the account the watcher acts as: `glab auth login`, with `--hostname <host>` for your own instance. The token needs the `api` scope, and the account a role that may push and merge.
2. For an instance other than gitlab.com, set `GITLAB_HOST` in the environment the watcher's service is installed from: its host (`gitlab.example.com`) or its base URL (`https://example.com/gitlab`). Where the instance lives under a subpath (such as `/gitlab`), also set `GITLAB_SUBFOLDER=gitlab` (or run `glab config set subfolder gitlab --host example.com -g`) so `glab api` routes under that prefix.
3. Pick the provider for the repository: `cedarloom config set --scope local providers.repository gitlab`, run in the clone.

How it maps GitLab:

- A repository is `group/project`. A project in a subgroup is not supported.
- A pipeline is a CI run and each of its jobs a check, beside the commit statuses other tools set. A failed job with `allow_failure` is neutral; a manual job that blocks its pipeline needs an action.
- A merge is a squash merge pinned to the checked head (`sha`). The provider never asks GitLab to merge later (`auto_merge`).
- A merge request discussion is a review thread. An approval counts for a head only when it came after that head was pushed. GitLab requests reviews of users, not of groups.
- A line of a description or reply that starts with a [quick action](https://docs.gitlab.com/user/project/quick_actions/), such as `/merge`, is escaped, so GitLab shows it and does not run it.
- A project with merge trains gets no merge from the watcher: the provider does not add a merge request to a train.
- Vulnerabilities need GitLab Ultimate. Below it the provider reports none.
- The guard refuses the owner's steps on GitLab ([GitLab](../plugins/github.md#gitlab)). The `srt` [sandbox](sandbox.md) sets git's login up for GitHub alone, so a sandboxed worker cannot push to GitLab.
