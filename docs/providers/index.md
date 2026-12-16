# Providers

A provider is one interchangeable integration of one capability: the agent CLI a worker runs, the tool that hosts its session, its sandbox, the Git host, the issue tracker and where notifications go ([decision 0009](../decisions/0009-providers-by-capability.md)). This page lists the providers of each capability, which of them are supported or experimental, and how to pick the Git host and the issue tracker of a repository.

## Support

A supported provider runs in CedarLoom's own tests and on real accounts. An experimental one keeps its contract against responses recorded from the vendor's documentation, never against a live account: `cedarloom config show`, `cedarloom doctor` and `cedarloom setup` mark it `(experimental)`, and the watcher logs it once per repository ([Config](../watcher/config.md#keys)).

Repository providers (branches, pull requests, checks and merges) and issue providers (issues, their labels, comments and blockers):

| Provider | Status | Repository | Issues | Self-hosted |
|---|---|---|---|---|
| GitHub | supported | `github` | `github` | GitHub Enterprise Server through gh's `GH_HOST`; the watcher's links still name github.com |
| Linear | experimental | none | `linear` | cloud only (`api.linear.app`); `LINEAR_HOST` overrides the API host |
| Jira | experimental | none | `jira` | Cloud (`*.atlassian.net`, `/rest/api/3`, ADF) and Data Center (`/rest/api/2`, Bearer token) selected by `JIRA_URL` |
| GitLab | experimental | none | `gitlab` | self-managed GitLab through `GITLAB_HOST` (default `gitlab.com`) |
| Gitea and Forgejo | experimental | `gitea`, `forgejo` | `gitea`, `forgejo` | self-hosted instances through `GITEA_HOST` (default `gitea.com`) or `FORGEJO_HOST` (default `codeberg.org`) |
| Azure DevOps | experimental | none | `azure` | Azure DevOps Services (`dev.azure.com`) and Server through `AZURE_DEVOPS_ORG_URL` |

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

## Linear

The `linear` issue provider (`experimental`, guarded) talks to Linear's GraphQL API at `api.linear.app` (override with `LINEAR_HOST`). Set `LINEAR_API_KEY` to a personal API key or OAuth token, or configure `workers.tokens.linear` for sandboxed workers.

Use the Linear team key (for example `ENG`) as the repository identifier; issues resolve as `<TEAM>-<n>`. Workflow state types `completed` and `canceled` map to `CLOSED` and all others to `OPEN`. Duplicates use `duplicate` relations, blockers use `blocks` relations, events come from issue history, and closing pull requests come from GitHub attachments. Linear has no native pull requests, so `commentPullRequest` throws. Watcher repositories currently require `owner/repo` and do not yet map a separate team key; list trusted Linear accounts in `trustedAuthors` because non-admin commenters report `association: 'NONE'`.

```sh
cedarloom config set --scope local providers.issues linear
```

## Jira

The `jira` issue provider (`experimental`, guarded) talks to Jira Cloud (`/rest/api/3`, Atlassian Document Format converted both ways) when `JIRA_URL` names an `*.atlassian.net` host, and Jira Data Center (`/rest/api/2`, Markdown/text bodies) for any other base URL. Set `JIRA_URL` to your site URL and `JIRA_API_TOKEN` (or `workers.tokens.jira` in the sandbox); on Cloud also set `JIRA_EMAIL` for Basic authentication (Data Center sends a Bearer token).

Use the Jira project key (for example `PROJ`) as the repository identifier; issues resolve as `<PROJ>-<n>`. Lists use JQL search, closing picks a Done-category transition with a resolution, `Blocks` and `Duplicate` issue links handle blockers and duplicates, events come from the issue changelog, and closing pull requests come from remote links whose title or branch names the issue key. Jira creates labels on the fly and has no native pull requests, so `createLabel` is a no-op and `commentPullRequest` throws. Watcher repositories currently require `owner/repo` and do not yet map a separate project key; list trusted Jira accounts in `trustedAuthors` because unverified commenters report `association: 'NONE'`.

```sh
cedarloom config set --scope local providers.issues jira
```

## GitLab

The `gitlab` issue provider (`experimental`, guarded) talks to GitLab's REST API v4 (`/api/v4`) on `gitlab.com` or the host `GITLAB_HOST` names. Set `GITLAB_TOKEN` to a personal, project or group access token with `api` scope, or configure `workers.tokens.gitlab` for sandboxed workers.

Use the project path (for example `group/project` or `group/sub/project`) as the repository identifier. Closing and reopening use `state_event`, duplicates post the `/duplicate` quick action, closing merge requests come from `closed_by`, blockers use `is_blocked_by` issue links, and events combine `resource_label_events` and `resource_state_events`. Unverified commenters report `association: 'NONE'`, so list trusted GitLab accounts in `trustedAuthors`.

```sh
cedarloom config set --scope local providers.issues gitlab
```

## Gitea and Forgejo

The `gitea` and `forgejo` repository and issue providers (`experimental`, guarded) share one implementation per capability over the `/api/v1` REST API. Set `GITEA_HOST` and `GITEA_TOKEN` for Gitea (default host `gitea.com`), or `FORGEJO_HOST` and `FORGEJO_TOKEN` for Forgejo (default host `codeberg.org`); sandboxed workers read `workers.tokens.gitea` or `workers.tokens.forgejo`.

Use `owner/repo` as the repository identifier.

- **Repository:** squash merges are pinned with `head_commit_id`, auto-merge is never requested (`merge_when_checks_succeed` is never sent, and `disableAutoMerge` cancels any scheduled merge), commit statuses map to checks, Actions runs and jobs are read where the server exposes them (404/501 degrades gracefully), review thread resolution and replies report `unsupported` on servers that lack those endpoints, security alerts return none, and merge queues are unsupported. Open pull requests expose no speculative test merge commit. The `srt` [sandbox](sandbox.md) sets git's credential helper for GitHub alone, so a sandboxed worker cannot push to Gitea or Forgejo.
- **Issues:** blockers use `/dependencies`, events and closing pull requests come from `/timeline`, duplicates add the `duplicate` label and close the issue, and label removal deletes by label id. Non-owner commenters report `association: 'NONE'`, so list trusted accounts in `trustedAuthors`.

```sh
cedarloom config set --scope local providers.repository gitea
cedarloom config set --scope local providers.issues gitea
cedarloom config set --scope local providers.repository forgejo
cedarloom config set --scope local providers.issues forgejo
```

## Azure DevOps

The `azure` issue provider (`experimental`, guarded) talks to Azure Boards over the REST API (`_apis/wit`, `api-version=7.1`) on Azure DevOps Services (`dev.azure.com`) or an Azure DevOps Server collection URL set in `AZURE_DEVOPS_ORG_URL`. Set `AZURE_DEVOPS_EXT_PAT` to a personal access token with Work Items (and Code for pull request comments) scope, or configure `workers.tokens.azure` for sandboxed workers.

Use `org/project/repo` (or `project/repo` / `project` when `AZURE_DEVOPS_ORG_URL` names the organization or collection) as the repository identifier. Lists run WIQL queries followed by `workitemsbatch`, labels map to `System.Tags` (`createLabel` is a no-op since tags are created on assignment), blockers use `Predecessor` (`System.LinkTypes.Dependency-Reverse`) relations, duplicates add a `System.LinkTypes.Duplicate-Reverse` (`Duplicate Of`) relation and close the work item, events come from `/updates`, and closing pull requests come from `ArtifactLink` pull request links. Unverified commenters report `association: 'NONE'`, so list trusted Azure DevOps accounts in `trustedAuthors`.

```sh
cedarloom config set --scope local providers.issues azure
```
