# Providers

A provider is one interchangeable integration of one capability: the agent CLI a worker runs, the route an open-weight model is served on, the tool that hosts its session, its sandbox, the Git host, the issue tracker and where notifications go ([decision 0009](../decisions/0009-providers-by-capability.md)). This page lists the providers of each capability, which of them are supported or experimental, and how to pick the Git host and the issue tracker of a repository.

## Support

One rule says when a provider is supported and when it is experimental: [When an entry is supported](https://cedarloom.github.io/cedarloom/experimental#when-an-entry-is-supported), on the page that names the check each experimental one still lacks. GitLab, Gitea and Forgejo are supported at the versions the weekly [live contract suite](#live-contract-suite) runs, GitLab 19.7, Gitea 28.5 and Forgejo 17.0; on another version an operation may behave otherwise. Of GitLab that covers what its Free plan has: what only the paid plans have is [not tested](#gitlab). An experimental provider is marked: `cedarloom config show`, `cedarloom doctor` and `cedarloom setup` mark it `(experimental)`, and the watcher logs it once per repository ([Config](../watcher/config.md#keys)).

Repository providers (branches, pull requests with their labels and comments, checks and merges) and issue providers (issues, their labels, comments and blockers):

| Provider | Status | Repository | Issues | Self-hosted |
|---|---|---|---|---|
| GitHub | supported | `github` | `github` | GitHub Enterprise Server through gh's `GH_HOST`; the watcher's links still name github.com |
| [Linear](#linear) | experimental | none | `linear` | cloud only (`api.linear.app`); `LINEAR_HOST` overrides the API host |
| [Jira](#jira) | experimental | none | `jira` | Cloud (`*.atlassian.net` or `api.atlassian.com/ex/jira/<cloud id>`, `/rest/api/3`, ADF) and Data Center (`/rest/api/2`, Bearer token) selected by `JIRA_URL` |
| [GitLab](#gitlab) | supported (Free, 19.7) | `gitlab` | `gitlab` | GitLab Self-Managed and Dedicated through `GITLAB_HOST` (default `gitlab.com`) and `GITLAB_SUBFOLDER` |
| [Gitea and Forgejo](#gitea-and-forgejo) | supported (Gitea 28.5, Forgejo 17.0) | `gitea`, `forgejo` | `gitea`, `forgejo` | self-hosted instances through `GITEA_HOST` (default `gitea.com`) or `FORGEJO_HOST` (default `codeberg.org`) |
| [Azure DevOps](#azure-devops) | experimental | `azure` | `azure` | Azure DevOps Services (`dev.azure.com`) and Server through `AZURE_DEVOPS_ORG_URL` |

The [provider matrix](matrix.md) shows what each of them supports, operation by operation, with the host's documentation for each gap.

The watcher starts and continues no worker in a repository whose repository or issue provider the guard does not cover ([guard](../plugins/github.md#guard)).

Log in with the host's own CLI or token as its section says; on GitHub, `gh auth login`. A token a section names by a variable is read from the environment of the program that asks: the commands take your shell's, and the watcher's service gets none of it, so name the token for the service too, in `workers.tokens` ([The watcher's token](#the-watchers-token)). `cedarloom doctor` checks the repository provider's login, and that of each issue provider on another host, those of `providers.issueMap` too; `cedarloom todo` lists each as a step while it fails. The `cedarloom` command makes its host calls through the installed plugin's `packages/providers/src/call.mts`, on the providers each repository's config names. `cedarloom answer` reads a question through any issue provider: GitHub in one GraphQL call, the others from the issue, its comments and its label events, and an edited post is no question there. On a host other than GitHub the number names an issue, never a pull request, and a tracker of `providers.issueMap` goes by its `KEY-n`.

The other capabilities:

| Capability | Providers | Configured by |
|---|---|---|
| agent | `claude`, `codex`, `antigravity`, `opencode` and `copilot` (the `opencode` and `copilot` workers experimental) | `agents` and the model roles ([Model map](../plugins/index.md#model-map)) |
| accounts | `signed-in` or `<extension id>/<provider>` from an approved extension, as `cswap/cswap` | `accounts` ([Accounts providers](accounts.md)) |
| model | `openrouter`, `deepseek`, `moonshotai`, `zai`, `minimax`, `alibaba`, `mistral` and model servers `<extension id>/<provider>` from an approved extension, all experimental, and `openai-compatible` | each one's key or endpoint variable, and `workers.models` for the watcher ([Model providers](models.md)); a `models.build` candidate `{ "agent": "opencode", "model": "<provider id>/<repo id>" }` for a model server in `modelServers` ([Model servers](models.md#model-servers)) |
| session | `plain`, `terminal`, `orca` or `<extension id>/<provider>` from an approved extension | `session` ([Session providers](session.md), [Orca](orca.md)) |
| sandbox | `none`, `srt`, `podman`, `docker` (Antigravity worker experimental, and `sandboxRuntime` but for `runsc` on Docker) | `sandbox` ([Sandbox](sandbox.md)) |
| notify | `desktop`, `ntfy`, `chat`, `command` | `notify` ([Config](../watcher/config.md#keys)) |
| batch | `<extension id>/<provider>` from an approved extension | a `models.judge` candidate `{ "agent": "opencode", "model": "<extension id>/<provider>/<repo id>" }` ([Extension batch providers](models.md#extension-batch-providers)) |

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

`providers.issueMap` maps each key of an outside tracker, a Linear team key (`ENG`), a Jira project key (`PROJ`) or a tracker path, to the issue provider that serves it and the watched repository its issues build in, each repository once:

```json
{
  "providers": {
    "issueMap": { "PROJ": { "issues": "jira", "repo": "acme/site" } }
  }
}
```

A pull request's labels and comments go through the repository provider, which numbers a merge or pull request apart from the issues on GitLab and Azure DevOps, so an outside tracker names only the provider of its issues here. Only your local queue starts the issues of a mapped tracker ([Outside trackers](../watcher/start-order.md#outside-trackers)). An issue's title and body count only when each account that edited them is trusted too ([Trusted text](../watcher/follow-ups.md#trusted-text)): on GitHub the accounts that renamed the issue or are in the body's edit history, where a history past 100 renames or edits counts for nothing. A mapped GitHub repository's comment counts only while it is unedited, as GitHub's REST API names no editor of a comment. The last layer whose map holds a key gives the whole map; the project config cannot set it either.

On Jira, Linear, Azure DevOps, Gitea, Forgejo and GitLab, an HTTP 429 answer stops every further request of CedarLoom's processes on that machine to the host until the time its `Retry-After` header names, a minute without one: until then each call fails at once, without a retry.

Each repository and issue provider declares the events a flow trigger can fire on that it reports (`supportedEvents`), and reads them with `triggerEvents`; the [provider matrix](matrix.md#repository-trigger-events) lists them per provider. The other issue providers read their events through their own issue operations (`packages/providers/src/tracker/issue-events.mts`): the issues updated since the last read (the 30 updated last; Gitea lists by creation alone, so there up to 500 are read and sorted), each one's history and comments, and their issue list for `issue.labeled`. Jira Cloud names an assignee by account id; `issue.matched` takes each tracker's own language: GitLab a filter as JSON (`labels`, `not[labels]`, `assignee_username`, `author_username`, `milestone`, `search`, `in`), Gitea and Forgejo search text, Azure Boards a WIQL condition, Jira JQL and Linear an IssueFilter in JSON; each is checked before it is sent. GitLab reads assignee and status changes from the issue's system notes; a status change needs the work item statuses of GitLab Premium, and on Free that trigger never fires. The other repository providers read their pull request, release and CI lists through `packages/providers/src/tracker/repository-events.mts`, one call each (GitHub's and GitLab's CI lists also read the tags, so a tag's run has no branch); `pr.ready`, `pr.review-requested`, `pr.reviewed` and the check events read the history of the 10 newest updated pull requests, so a poll's calls are bounded. Azure DevOps lists no update time and reads its 10 newest active pull requests. Gitea and Forgejo read `pr.conflicted` from the pull requests their list gives as not mergeable, drafts left out (on Gitea, 10 at most). Gitea's single pull request names a conflict in `mergeable_state` ([go-gitea/gitea#40884](https://github.com/go-gitea/gitea/pull/40884), after v28.5.0). Where the host names none, `mergeable` is also false while the host tests the merge and after that test failed ([source](https://codeberg.org/forgejo/forgejo/src/branch/forgejo/models/issues/pull.go)), so a pull request counts once its head and base tip rested 5 minutes, a failed test counting as a conflict; the base's rest is its tip's committer date, so a push of older commits counts as rested; on such a Gitea, one untouched for 7 days counts for none, as Gitea tests it only when someone opens it ([source](https://github.com/go-gitea/gitea/blob/v28.5.0/services/pull/check.go)). The runs of Gitea and Forgejo carry no workflow name ([source](https://codeberg.org/forgejo/forgejo/src/branch/forgejo/modules/structs/action.go)), so there the `workflows` filter names the workflow's file, such as `ci.yml`; on Forgejo, `workflow.completed` reads the 50 newest started runs. `supportsEvent` in `packages/providers/src/registry.mts` answers false for any event or provider not declared. The events come from the catalog in `packages/contracts/src/trigger-events.mts` ([0020](../decisions/0020-trigger-event-catalog.md)); `cedarloom triggers events` shows which of them the configured providers report.

## The watcher's token

GitHub keeps the login in its own CLI. Every other provider reads a token from a variable: `GITLAB_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`, `AZURE_DEVOPS_EXT_PAT`, `JIRA_API_TOKEN` or `LINEAR_API_KEY`. The [service](../watcher/index.md#start-and-stop) `cedarloom start` writes holds no token. The watcher reads each one its environment lacks by its reference in `workers.tokens` of the user config, at the start of a poll. Save the token in a file only you can read, then:

```sh
cedarloom config set workers.tokens.gitea '{"file":"<its absolute path>"}'
```

`cedarloom start` names each token a watched repository or a tracker of `providers.issueMap` needs and the watcher would not get, and starts nothing. An unsandboxed worker inherits the watcher's token; a [sandboxed](sandbox.md) one gets that of its repository's providers. A new token counts after `cedarloom restart`, but for the [Microsoft Entra token](#azure-devops) of Azure DevOps, which the watcher reads again by itself.

## Linear

The `linear` issue provider (`experimental`, guarded) talks to Linear's GraphQL API at `api.linear.app` (override with `LINEAR_HOST`). Set `LINEAR_API_KEY` to a personal API key or OAuth token, and name it in `workers.tokens.linear` for the [watcher](#the-watchers-token) and sandboxed workers.

Use the Linear team key (for example `ENG`) as the repository identifier; issues resolve as `<TEAM>-<n>`. Workflow state types `completed`, `canceled` and `duplicate` map to `CLOSED` and all others to `OPEN`. Duplicates use `duplicate` relations, blockers use `blocks` relations, events come from issue history, and closing pull requests come from the issue's links to pull and merge requests of GitHub, GitLab, Gitea and Forgejo; one whose status Linear does not keep counts as open. Map the team key in `providers.issueMap` to queue its issues; their text counts only by `trustedAuthors`, which names a Linear account by its email. A title and body count only when each account in the issue's history that changed either is listed too, and count for nothing when that history is cut short; Linear names no editor of a comment, so an edited comment counts for nothing.

Linear [records no change](https://linear.app/docs/creating-issues) of an issue's first three minutes. A label the issue carries and its whole history does not name counts as set by the issue's creator as it was created. Where the issue's last update is later than its creation and every change its history, comments and attachments tell, an unknown account counts as having made that change: such a label then starts nothing, and the title and body count for nothing. Read the text, then remove the label and add it again, which Linear records as your change. A later recorded change, comment or attachment hides an unrecorded one, as Linear gives the last update alone, so let only people you trust edit the issues of a team CedarLoom works on.

```sh
cedarloom config set --scope local providers.issues linear
```

## Jira

The `jira` issue provider (`experimental`, guarded) talks to Jira Cloud (`/rest/api/3`, Atlassian Document Format converted both ways) when `JIRA_URL` names an `*.atlassian.net` host or Atlassian's gateway `api.atlassian.com`, and Jira Data Center (`/rest/api/2`, Markdown/text bodies) for any other base URL. Without `JIRA_URL` no request goes out and the error names the variable. Set `JIRA_URL` and `JIRA_API_TOKEN`, and name the token in `workers.tokens.jira` for the [watcher](#the-watchers-token) and sandboxed workers:

- **Cloud, an API token with scopes** (recommended, and the only kind a service account has): [create it](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/) for Jira with the scopes `read:jira-work`, `write:jira-work` and `read:jira-user`. It works at the gateway alone: set `JIRA_URL` to `https://api.atlassian.com/ex/jira/<cloud id>`, with the `cloudId` that `https://<your site>/_edge/tenant_info` shows without a login. Links still lead to your site. With `JIRA_EMAIL`, the account's email, the token goes out as Basic authentication, without it as a Bearer token. A list of [`sandboxDomains`](sandbox.md#network) needs `api.atlassian.com`.
- **Cloud, an API token without scopes**: set `JIRA_URL` to your site URL and `JIRA_EMAIL` to the account's email.
- **Data Center**: set `JIRA_URL` to your base URL; the token goes out as a Bearer token.

Use the Jira project key (for example `PROJ`) as the repository identifier; issues resolve as `<PROJ>-<n>`. Lists use JQL search, an issue is closed when its status is in the Done category, whatever the status is called, and closing picks a transition into it, and a resolution from those the transition offers, by the reason: completed (`Done`, `Resolved`, `Released` and the like), not planned (`Rejected`, `Won't Do`, `Cancelled`) or duplicate. A transition named only `Closed` fits each reason its resolution can say, and a completed issue or a linked duplicate without one. Only English names are read. Where no transition fits, the issue stays open: the watcher comments with the transitions Jira offers and adds the `needsHuman` label, and an applied backlog plan reports them. A new issue is a `Task`, or the project's first standard type where it has none of that name. `Blocks` and `Duplicate` issue links handle blockers and duplicates, and a closed issue with a link to the one it duplicates reads as a duplicate. On Cloud, checkboxes read as `- [ ]` and `- [x]` and are written back as checkboxes; statuses, dates, emoji, link cards and expand titles read as text and are written back as text. Events come from the issue changelog, which records no label set while an issue is created: a label the issue carries and its whole changelog does not name counts as set by the issue's creator then. Closing pull requests come from remote links whose title or branch names the issue key; a backlog read asks for the links only of issues whose changelog names one or comes back cut short, so a link an import set without a changelog entry is missing there. Jira creates labels on the fly, so `createLabel` is a no-op; `labelNames` lists every label on Jira Cloud, and none on Data Center, whose REST API has no label list. Map the project key in `providers.issueMap` to queue its issues; their text counts only by `trustedAuthors`, which names a Jira account by its username on Data Center and by its account ID on Cloud, never by its email, as Cloud shows an email only where the person's privacy settings let it. The account ID is the last part of the address of the person's Jira profile, and [`cedarloom doctor`](../cli/doctor.md) names it for an email in `trustedAuthors`. The `authors` and `assignees` of a trigger's filter name an account the same way. The author of a body is the issue's creator, not its reporter, which anyone who edits the issue sets. A title and body count only when each account in the changelog that changed the summary or description is listed too; a changelog not read to its end counts for nothing (on Cloud the check reads up to 20 pages of 100 changes, on Data Center the changelog as it comes with the issue), and so does an edited comment, as Jira names its last editor only.

```sh
cedarloom config set --scope local providers.issues jira
```

## GitLab

The `gitlab` repository and issue providers (guarded) talk to GitLab's REST API v4 (`/api/v4`) and GraphQL API (`/api/graphql`) on `gitlab.com` or the host `GITLAB_HOST` names. One token serves both, and no other program is needed.

1. Set `GITLAB_TOKEN` to a personal, project or group access token with `api` scope of the account the watcher acts as (and name it in `workers.tokens.gitlab` for the [watcher](#the-watchers-token) and sandboxed workers), and give the account a role that may push and merge. Outside a sandbox git does not read the token: give it its own access to the project, by SSH or a credential helper.
2. For an instance other than gitlab.com, set `GITLAB_HOST` in the environment the watcher's service is installed from: its host (`gitlab.example.com`) or its base URL (`https://example.com/gitlab`). The base URL may have a port and a subpath (`https://example.com:8443/gitlab`); `GITLAB_SUBFOLDER=gitlab` names the subpath too, where `GITLAB_HOST` has none. The token goes out over HTTPS alone, but for an instance on this machine (`http://localhost`).
3. Pick the providers for the repository in the clone:

```sh
cedarloom config set --scope local providers.repository gitlab
cedarloom config set --scope local providers.issues gitlab
```

4. List the GitLab logins whose issues and issue comments count in `trustedAuthors`, your own too: GitLab does not say that an issue's author owns the project.

What only GitLab's paid plans have is not tested on a real server: merge trains, blockers, approval rules, code owner approval, push rules, issue statuses with the event `issue.status-changed`, and vulnerabilities.

How it maps GitLab:

- A repository is the project's whole path, `group/project` or, in subgroups, such as `group/team/project`: 2 to 21 parts. Its owner, as in `owners` of the user config, is the top-level group and covers the projects in its subgroups.
- A pipeline is a CI run and each of its jobs a check, beside the commit statuses other tools set. A failed job with `allow_failure` is neutral; a manual job that blocks its pipeline needs an action.
- A merge is a squash merge pinned to the checked head (`sha`). The provider never asks GitLab to merge later (`auto_merge`).
- A merge request discussion is a review thread. An approval counts for a head only when it came after that head was pushed. GitLab requests reviews of users, not of groups.
- A line of a merge request's description or reply, or of an issue text or comment the watcher posts, that starts with a [quick action](https://docs.gitlab.com/user/project/quick_actions/), such as `/merge`, is escaped, so GitLab shows it and does not run it.
- A project with merge trains enabled (Premium) requires the train: the provider adds a merge request to it pinned to its head (`sha`, squash) in place of a merge, and a car that leaves the train gets the reason from GitLab's removal note. Taking a car out cancels its auto merge, as the API has no removal.
- Vulnerabilities need GitLab Ultimate, and are read through GraphQL: those detected or confirmed that the newest scan of the default branch still has. Below Ultimate the provider reports none.
- Required reviewers are the groups of the CODEOWNERS sections (`CODEOWNERS`, `docs/CODEOWNERS` or `.gitlab/CODEOWNERS`) of a protected branch that requires code owner approval (Premium), by the paths of each entry; below Premium, or without the protection, there are none. An owner that is a user, not a group, is left out, and the watcher cannot request a group, so it logs why.
- For issues, closing and reopening use `state_event`, duplicates post the `/duplicate` quick action, closing merge requests come from `closed_by`, blockers use `is_blocked_by` issue links (Premium; on Free no issue has a blocker and adding one fails), and events combine `resource_label_events` and `resource_state_events`. Unverified commenters report `association: 'NONE'`, so list trusted GitLab accounts in `trustedAuthors`. The editors of a title and body are the accounts whose system note, as GraphQL gives them, changed the title, the description or a checklist item; both count for nothing when a page of the system notes is missing or fails, or past 20 pages of 100. A note changed since it was created counts for nothing, as GitLab names the last editor of a note at most. Resolving a thread changes its notes too, so a note that asks for changes comes to you once after its thread was resolved.
- The guard refuses the owner's steps on GitLab ([GitLab](../plugins/github.md#gitlab)).

## Gitea and Forgejo

The `gitea` and `forgejo` repository and issue providers (guarded) share one implementation per capability over the `/api/v1` REST API. Set `GITEA_HOST` and `GITEA_TOKEN` for Gitea (default host `gitea.com`), or `FORGEJO_HOST` and `FORGEJO_TOKEN` for Forgejo (default host `codeberg.org`). Name the token in `workers.tokens.gitea` or `workers.tokens.forgejo` for the [watcher](#the-watchers-token) and sandboxed workers.

Give the token these rights (scopes):

| Right | For |
|---|---|
| `write:repository` | branches, pull requests, checks and merges |
| `write:issue` | issues, their labels and comments |
| `read:user` | the login CedarLoom acts as |
| `read:organization` | the teams that review, in an organization's repository |

`cedarloom doctor` names each right the token lacks. It asks for a write right with an empty request to a repository name both servers reserve (`-`), so it changes nothing. When the host refuses the watcher with an HTTP 403 that names a right, the watcher tells you once, as [your step](../watcher/scheduled.md#owner-steps), and leaves the repositories of that provider alone until it starts again: make a token with every right above, put it in the place of the old one and run `cedarloom restart`. Without `read:organization` alone it goes on, and requests no team's review.

Use `owner/repo` as the repository identifier.

- **Repository:** squash merges are pinned with `head_commit_id`, auto-merge is never requested (`merge_when_checks_succeed` is never sent, and `disableAutoMerge` cancels any scheduled merge), commit statuses map to checks, Actions runs and jobs are read where the server exposes them (404/501 degrades gracefully), a reply in a review thread is on Forgejo a comment of the same review on the same line, Forgejo has no API that resolves a thread, a comparison's files come from the raw diff the host serves, which on Forgejo is that of its one commit or of the open pull request from base to head (any other comparison gives none), a Forgejo run's link takes one call, as its page is numbered apart from the run, security alerts return none, and merge queues are unsupported. Open pull requests have no test merge commit, so the watcher merges the base into a head behind it before it judges the merge ([Merge](../watcher/follow-ups.md#merge)). A comment or review on a pull request counts when its author has write access ([Trusted text](../watcher/follow-ups.md#trusted-text)). Both hosts show another account's access only to an administrator of the repository: with the token of any other account, list the accounts you trust in `trustedAuthors`. Both answer that a draft, and a pull request whose merge they still test, cannot be merged, so the merge state is unknown until the host names a conflict or has had 5 minutes to test the merge.
- **Issues:** blockers use `/dependencies`, events and closing pull requests come from `/timeline`, duplicates add the `duplicate` label and close the issue, and label removal deletes by label id. Non-owner commenters on an issue report `association: 'NONE'`, so list trusted accounts in `trustedAuthors`. Neither server names who edited a body or comment. Both let only its author and accounts with write access to the issues change an issue's title or body and refuse anyone else (HTTP 403), so in the repository's own tracker an edit by an unnamed account counts, and the issue counts when its author does. That access is the issues permission alone: an organization team with write access to issues but not to code can change the text of a trusted author's issue, and the watcher then builds it, so give that permission only to accounts you trust. In an outside tracker, or one on another host than the repository, such an edit counts for nothing, unless the title and body are still those the ticket's run started with. Gitea 1.26 and later counts the edits of a body and names who renamed an issue, and one renamed counts when each account that renamed it is trusted. A comment or review, and on Forgejo and older Gitea an issue, edited in the second of its creation is not told from an unedited one. Forgejo and older Gitea tell only that an issue changed, which a comment, label or state change does too: an issue changed since it was created counts as edited by an unnamed account there, so the watcher starts no labelled issue of such an outside tracker and hands it to you. Work on it in a session of your own. An issue from before the release of Gitea 1.26 (2026-04-18) follows that rule on every version, as the count holds no edit from before a server ran Gitea 1.23; on a server that first ran 1.23 after that date, check the edit history of older issues of an outside tracker before you label them. A [plan](../plugins/questions.md#plan-issues) whose author is not trusted does not run on Gitea or Forgejo once its body changed, which ticking an item does, or, on Forgejo and older Gitea, once it has a label: file its items yourself. A comment changed since it was created counts for nothing, and so does a review with a text whose timeline entry changed since. A push that changes the line an inline comment is on changes the comment too.

```sh
cedarloom config set --scope local providers.repository gitea
cedarloom config set --scope local providers.issues gitea
cedarloom config set --scope local providers.repository forgejo
cedarloom config set --scope local providers.issues forgejo
```

## Azure DevOps

The `azure` repository and issue providers (`experimental`, guarded) talk to Azure Repos and Azure Boards over the REST API (`api-version=7.1`, `7.1-preview.1` for policy evaluations, `7.2-preview.1` for Advanced Security alerts and, on Azure DevOps Services, `7.2-preview` for work items, whose Markdown it documents) on Azure DevOps Services (`dev.azure.com`) or an Azure DevOps Server collection URL set in `AZURE_DEVOPS_ORG_URL`. CedarLoom reads the token from `AZURE_DEVOPS_EXT_PAT`, and the [watcher](#the-watchers-token) and sandboxed workers get it from `workers.tokens.azure`. It takes two kinds and tells them apart by their form:

- **A Microsoft Entra token**, which [Microsoft recommends](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra) on Azure DevOps Services. It lives for about an hour, so name a command that prints one, never a file. With the Azure CLI, run `az login` as an account of the tenant your organization is connected to, then name the absolute path of `az`:

  ```sh
  cedarloom config set workers.tokens.azure '{"command":["/opt/homebrew/bin/az","account","get-access-token","--resource","499b84ac-1321-427f-aa17-267ca6975798","--query","accessToken","-o","tsv"]}'
  ```

  The watcher runs the command again at the first poll in the last 5 minutes of the token, and once after Azure DevOps refuses it. When the next token is refused too, the watcher says so and waits for that token's end or a restart. The token has every right of its account, so sign in with one that reaches the watched projects alone. A worker keeps the token it started with: once that ends, its own calls to Azure DevOps fail.
- **A personal access token** for one organization, with Code, Build, Policy (Read), Work Items, Identity (Read) and Advanced Security (Read) scope. Use it on Azure DevOps Server, or where no Entra token can be had. Do not make one for all accessible organizations: on Azure DevOps Services those [stop working on 27 January 2027](https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/).

Azure DevOps redirects a request without a valid token to its sign-in page: the error then says that the token is missing or expired.

Use `org/project/repo` on Azure DevOps Services (or `project/repo` when `AZURE_DEVOPS_ORG_URL` names the organization or Server collection) as the repository identifier. A clone address whose project or repository has a space in its name is recognised, but a `repos` key, a flow and a command's repository argument do not take such a name yet.

- **Repository:** squash completions pin `lastMergeSourceCommit` and re-read the pull request before and after completion (for up to 15 seconds while Azure DevOps has the merge queued), a description over 4,000 characters is cut at a paragraph with its closing lines kept, and the rest goes in a closed comment of the pull request, which reads join to it again, auto-complete is never requested (`disableAutoMerge` clears `autoCompleteSetBy`), checks combine latest-iteration pull request statuses with branch policy evaluations (failing closed on HTTP 403), builds map to CI runs with timeline jobs and plain-text logs, review threads resolve with `status: 'fixed'`, security alerts are the active alerts of Advanced Security (an add-on, read on Azure DevOps Services from `advsec.dev.azure.com`, the first 100 of the default branch, none where the project lacks it or the token may not read it; the API gives no ecosystem or patched version), required reviewers are the blocking automatically included reviewers policy by its path filters (a filter that leaves paths out is not read), and merge queues are unsupported. Azure DevOps Server support is limited to collections reachable over REST API 7.1.
- **Issues:** descriptions and comments are sent as Markdown on Azure DevOps Services, where CedarLoom's first edit of a description stored as HTML makes it Markdown for good, and as HTML that shows the Markdown on a Server collection; HTML written on the site reads as Markdown. Lists run WIQL queries followed by `workitemsbatch`, labels map to `System.Tags` (`createLabel` is a no-op since tags are created on assignment, and `labelNames` lists the project's tags), a new work item takes the default type of the project's requirement category (`Issue` in Basic, `User Story` in Agile, `Product Backlog Item` in Scrum), a work item is closed in a state its own type has in the category Completed or Removed, or in the category Resolved under a usual closing name such as `Resolved` (in CMMI, `Resolved` closes a Bug and leaves a Requirement open, where it is in progress), blockers use `Predecessor` (`System.LinkTypes.Dependency-Reverse`) relations, duplicates add a `System.LinkTypes.Duplicate-Reverse` (`Duplicate Of`) relation and close the work item, events come from `/updates`, and closing pull requests come from `ArtifactLink` pull request links. Unverified commenters report `association: 'NONE'`, so list trusted Azure DevOps accounts in `trustedAuthors`. The editors of a title and body are the accounts whose revision changed either; both count for nothing when a page of the revisions is missing or fails, or past 20 pages of 200. A comment edited once counts when its editor does; one edited more often counts for nothing, as Azure DevOps names the last editor only. A pull request comment changed since it was published counts for nothing, as it names no editor. A pull request label keeps no history there, so removing `cl:needs-human` settles no such comment: resolve its thread, or delete the comment. An account has write access when it is in a team of the project and its effective permissions on the repository allow Contribute.

```sh
cedarloom config set --scope local providers.repository azure
cedarloom config set --scope local providers.issues azure
```

## Live contract suite

`packages/providers/test/live-contract.test.mts` runs the operations and trigger events of a repository and issue provider against a running host: issues with their labels, comments, blockers and events, a pull request from its opening through reviews, branch rules and checks to its merge, a conflict, a release and a workflow run. It makes test repositories and a second account, and removes them at the end. It covers Gitea, Forgejo and GitLab. On GitLab the test project sits in a subgroup, and its top-level group stays marked for deletion until GitLab's retention time ends. `packages/watcher/test/live-merge.test.mts` runs with it: whole polls of the watcher merge a pull request, one behind its base and, but for GitLab, whose Free plan requires none, one that needs an approval at each autonomy level that merges, and their issues close; at `none` nothing merges. So does `packages/watcher/test/live-loop.test.mts`, about two minutes on Gitea or Forgejo: the watcher process, with a scripted agent in place of a model, takes three ready tickets from pick to merged and closed, a plain one, one with `cl:refine` and one whose pull request gets a change request from a colleague with write access. It then takes a queued ticket of an [outside tracker](../watcher/start-order.md#outside-trackers), a second repository on each host the run was given, the same way.

This starts Gitea and Forgejo in containers from pinned images, runs the suite and removes the containers. It needs a running Podman, or Docker with `docker` as the argument, and the setup of [Development](../development.md#checks):

```sh
node .github/scripts/live-hosts.mjs podman
```

`node .github/scripts/live-hosts.mjs podman gitlab` does the same with GitLab Community Edition. It needs an engine with 6 GB of memory for the container, and takes some minutes to start.

To run it on an instance of your own, name the instance and a token of an administrator with every scope. Use a throwaway instance, never one with real accounts. A provider without both variables is skipped:

```sh
CEDARLOOM_LIVE_GITEA_HOST=http://localhost:3000 CEDARLOOM_LIVE_GITEA_TOKEN="$(cat <token file>)" \
  node --import ./.github/scripts/plugin-test-env.mjs --test packages/providers/test/live-contract.test.mts
```

Forgejo takes `CEDARLOOM_LIVE_FORGEJO_HOST` and `CEDARLOOM_LIVE_FORGEJO_TOKEN`, GitLab `CEDARLOOM_LIVE_GITLAB_HOST` and `CEDARLOOM_LIVE_GITLAB_TOKEN`, whose scopes are `api` and `sudo`. An instance other than `localhost` needs HTTPS.

The workflow `live-providers.yml` runs the suite weekly and by hand, needs no secret, and never runs on a pull request. Its job summary lists for each provider what passed, what failed with the host's error, what no step runs, what the host's edition lacks, and what the provider declares as not supported. A failed weekly run opens an issue. A provider that passes the contract suite alone stays experimental: [the rule](https://cedarloom.github.io/cedarloom/experimental#when-an-entry-is-supported) asks for a ticket from pick to merged too.

GitLab runs as its Community Edition, which lacks what the [paid plans](#gitlab) have. No runner takes a job in the suite, so no job log is read, and no team is read either.

Another provider is one more entry of `HOSTS` in `packages/providers/test/live-hosts.mts`.
