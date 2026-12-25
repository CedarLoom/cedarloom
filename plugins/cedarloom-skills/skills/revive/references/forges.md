# Forge commands

Return to [SKILL.md](../SKILL.md) for the steps. Everything here reads. Take the section of the repository's forge, fill in number and repository, and quote every value.

For all of them, git does the comparing. `<default>` is the remote's default branch, `<head>` the commit read below:

- **Since the work left:** `git log --oneline --follow <merge base>..origin/<default> -- <file>`, one file per call; the merge base is `git merge-base origin/<default> <head>`.
- **The work:** `git log --format='%h %an %s' <merge base>..<head>` and `git diff <merge base> <head>`.
- **A name the work adds or changes:** `git grep -n <name> origin/<default>` and `git log -S<name> --oneline <merge base>..origin/<default>`.
- **A plain branch without a pull request:** these three are the whole reading, plus a search for a pull request with that head.

## GitHub (`gh`)

On another host set `GH_HOST=<host>` for every call.

- **Pull request:** `gh pr view 123 --repo owner/repo --json title,body,state,author,baseRefName,headRefName,headRefOid,headRepository,headRepositoryOwner,isCrossRepository,maintainerCanModify,closingIssuesReferences,commits,files,reviews,comments`
- **Linked issue:** `gh issue view 45 --repo owner/repo --json title,body,state,stateReason,comments`
- **Inline comments:** `gh api repos/owner/repo/pulls/123/comments --paginate`
- **Head:** `git fetch origin refs/pull/123/head`, which also works after the branch is gone.
- **Pull request of a commit:** `gh api repos/owner/repo/commits/<sha>/pulls`
- **Others on the same files:** `gh pr list --repo owner/repo --state open --json number,title,files`
- **May the user push?** `gh repo view <head owner>/<head repo> --json viewerPermission` says `WRITE`, `MAINTAIN` or `ADMIN`; or `maintainerCanModify` is true and the user has one of these on the base repository.

## GitLab (`glab`)

On another host set `GITLAB_HOST=<host>` for every call. `:id` is the URL-encoded project path.

- **Merge request:** `glab mr view 123 --repo group/project --output json` and `glab mr view 123 --repo group/project --comments`
- **Linked issue:** `glab issue view 45 --repo group/project --comments --output json`
- **Inline comments:** `glab api projects/:id/merge_requests/123/discussions --paginate`
- **Head:** `git fetch origin refs/merge-requests/123/head`
- **Merge request of a commit:** `glab api projects/:id/repository/commits/<sha>/merge_requests`
- **Others:** `glab mr list --repo group/project --output json`
- **May the user push?** The source project's `permissions` in `glab api projects/<source project id>`: access level 30 or more; or `allow_collaboration` is true on the merge request and the user has that level on the target.

## Gitea (`tea`) and Forgejo (`fj`)

- **Pull request, Gitea:** `tea pulls 123 --repo owner/repo --comments --output json`; its inline comments: `tea pulls review-comments 123 --repo owner/repo --output json`
- **Pull request, Forgejo:** `fj pr view 'owner/repo#123'`, then the same with `comments`, `files` or `commits` at the end.
- **Linked issue:** `tea issues 45 --repo owner/repo --comments --output json`, `fj issue view 'owner/repo#45'` and the same with `comments`
- **Head:** `git fetch origin refs/pull/123/head`
- **Pull request of a commit:** `GET /api/v1/repos/owner/repo/commits/<sha>/pull`, with `tea api` on Gitea.
- **Others:** `tea pulls list --repo owner/repo --state open`, `fj pr search --repo owner/repo --state open`
- **May the user push?** `permissions.push` in `GET /api/v1/repos/<head owner>/<head repo>`; or `allow_maintainer_edit` is true on the pull request and the user may push to the base.

## Azure DevOps (`az`)

- **Pull request:** `az repos pr show --id 123 --org https://dev.azure.com/<org> --output json`; the head is `lastMergeSourceCommit.commitId`, its branch `sourceRefName`.
- **Linked work items:** `az repos pr work-item list --id 123 --org https://dev.azure.com/<org> --output json`, then `az boards work-item show --id 45 --org https://dev.azure.com/<org> --output json`
- **Comments:** `az devops invoke --org https://dev.azure.com/<org> --area git --resource pullRequestThreads --route-parameters project=<project> repositoryId=<repository> pullRequestId=123 --output json`
- **Head:** `git fetch origin <sourceRefName>`; after the branch is gone, `git fetch origin <commit ID>`.
- **Others and earlier ones:** `az repos pr list --org https://dev.azure.com/<org> --project <project> --repository <repository> --status all --output json`. A completed one names its merge commit in `lastMergeCommit`.
- **May the user push?** No read answers it: start from the pull request's branch, and let a refused push decide for a branch of the user's own.
