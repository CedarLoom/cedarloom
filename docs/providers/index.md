# Providers

A provider is one interchangeable integration of one capability: the agent CLI a worker runs, the tool that hosts its session, its sandbox, the Git host, the issue tracker and where notifications go ([decision 0009](../decisions/0009-providers-by-capability.md)). This page lists the providers of each capability, which of them are supported or experimental, and how to pick the Git host and the issue tracker of a repository.

## Support

A supported provider runs in CedarLoom's own tests and on real accounts. An experimental one keeps its contract against responses recorded from the vendor's documentation, never against a live account: `cedarloom config show`, `cedarloom doctor` and `cedarloom setup` mark it `(experimental)`, and the watcher logs it once per repository ([Config](../watcher/config.md#keys)).

Repository providers (branches, pull requests, checks and merges) and issue providers (issues, their labels, comments and blockers):

| Provider | Status | Repository | Issues | Self-hosted |
|---|---|---|---|---|
| GitHub | supported | `github` | `github` | GitHub Enterprise Server through gh's `GH_HOST`; the watcher's links still name github.com |

The watcher starts and continues no worker in a repository whose repository or issue provider the guard does not cover ([GitHub guard](../plugins/github.md#github-guard)).

The other capabilities:

| Capability | Providers | Configured by |
|---|---|---|
| agent | `claude`, `codex`, `antigravity`; `opencode` for interactive sessions only | `agents` and the model roles ([Model map](../plugins/index.md#model-map)) |
| session | `plain`, `terminal`, `orca` or a command of your own | `session` ([Session providers](session.md)) |
| sandbox | `none`, `seatbelt` | `sandbox` ([Sandbox](sandbox.md)) |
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
