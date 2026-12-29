# Forge setup

Contents: [The recommended setup](#the-recommended-setup), [Read](#read), [Recommend](#recommend), [Write it as code](#write-it-as-code), [Applying live](#applying-live).

The forge (GitHub, GitLab, Gitea, Forgejo or Azure DevOps) is where the team's rules live: who may merge, what must pass first, how releases go out. This category helps the user see how their setup compares with a recommended one, explains why each suggestion helps, and, once they agree, writes the change as code. It is a suggestion, not a standard: a team with its own setup keeps it, and the report says so.

## The recommended setup

One example of a setup that works well, after the practice in [LandinHaus/handbook](https://github.com/LandinHaus/handbook/blob/main/docs/ci.md):

- **Settings as code.** The repository and organization settings live in files, reviewed in pull requests, planned on the pull request, applied after the merge from a protected environment, and checked for drift on a schedule.
- **A ruleset on the default branch.** No deletion, no force push, changes through pull requests with resolved conversations, one required status check, CodeQL results, linear history, signed commits, and a merge queue where the plan offers one (public repositories an organization owns, or Enterprise Cloud): ready pull requests are tested together and merge in order, without updating each branch by hand.
- **Merge methods.** Squash only, head branch deleted after the merge.
- **CI.** One required job (`check`) that needs every gate, runs with `if: always()`, on `pull_request` and `merge_group`; no workflow-level path filter on it. Workflows start with `permissions: {}`, pin actions by full SHA, and the default workflow token is read only.
- **Code scanning.** CodeQL on every pull request and on the default branch.
- **Dependencies.** Dependabot or Renovate for every ecosystem, GitHub Actions included, with a cooldown of a few days and grouped minor and patch updates.
- **Releases.** release-please (or changesets) opens the release pull request; packages publish with npm trusted publishing from an environment that deploys from the default branch only.
- **Security.** Secret scanning with push protection, Dependabot alerts and security updates, private vulnerability reporting on public repositories, approval before workflows run on an outside contributor's fork pull request.
- **Organization.** Two-factor authentication required, base permission read or none, read-only workflow token by default.

## Read

**GitHub:** `node <this skill's folder>/scripts/forge.mjs <owner/repo | owner> [--json]` reads everything above that the API shows, read only, and prints each check as `ok`, `change` (with its reason), `note` or `unread`. An `unread` check is one the login cannot see (most security settings show to admins only): report it as unknown and name the permission that would show it, never as set up. An owner audits its organization settings, then each repository that is not archived or a fork. The script reads the workflow files for CodeQL on pull requests and the release action; read them yourself for the required job, `permissions: {}` and SHA pins. A `note` on an environment names the branches that deploy there: say whether that is what the user wants.

**Other forges**, with their CLIs, where the user has them:

| Forge | Read |
|---|---|
| GitLab | `glab api projects/:id/protected_branches`, `projects/:id` (`merge_method`, `merge_trains_enabled`, `only_allow_merge_if_pipeline_succeeds`, `only_allow_merge_if_all_discussions_are_resolved`, `remove_source_branch_after_merge`), `projects/:id/approval_rules` and `projects/:id/push_rule` (`reject_unsigned_commits`; Premium), `projects/:id/protected_environments`; SAST and dependency scanning in `.gitlab-ci.yml`; Renovate for updates |
| Gitea, Forgejo | `tea api repos/{owner}/{repo}/branch_protections` (recent `tea`; Forgejo serves the same path) for required checks, approvals, signed commits and push limits; `repos/{owner}/{repo}` for merge styles; Actions workflows in `.gitea/workflows` or `.forgejo/workflows`; Renovate for updates. No CodeQL equivalent is built in |
| Azure DevOps | `az repos policy list --repository-id <id> --branch <default branch>`: minimum reviewers, build validation (the required check), comment resolution, merge strategy, required reviewers; `az pipelines` environments with approvals and checks; Dependabot or Renovate in a pipeline; GitHub Advanced Security for Azure DevOps for code scanning |

A feature the forge lacks is a `note` that names the gap, never a change.

## Recommend

One finding per gap: what it is now, the suggested setting, why it helps in one plain sentence, and the risk of changing it. Warm and direct: "Turn on push protection, so a token pasted by mistake never lands" beats "push protection disabled". Group them by what the user gains (safer merges, fewer surprises at release, less manual upkeep). Where the team chose differently on purpose (merge commits, no signatures), say the setup is fine as it is.

## Write it as code

An approved change goes into files on a branch, in a pull request, never straight into the live settings:

- **Where the repository already manages settings as code** (Terraform or OpenTofu, a settings repository, a ruleset JSON folder), change those files.
- **Otherwise, for a few repositories:** one ruleset JSON file per ruleset (the body of `POST /repos/{owner}/{repo}/rulesets`), kept in the repository, with the command that applies it in the pull request body: `gh api --method PUT repos/{owner}/{repo}/rulesets/<id> --input <file>` (`POST` for a new one).
- **For many repositories or several forges:** OpenTofu or Terraform with the forge's provider: `integrations/github` (`github_repository_ruleset`, `github_repository`, `github_actions_repository_permissions`), `gitlabhq/gitlab` (`gitlab_branch_protection`, `gitlab_project`), `microsoft/azuredevops` (`azuredevops_branch_policy_*`); community providers exist for Gitea and Forgejo, so check the one picked manages branch protection. `tofu plan` runs on the pull request, `apply` after the merge from a protected environment.
- **CI, CodeQL, Dependabot or Renovate and release files** are ordinary files: write them, pin actions by SHA, and follow the repository's rules for CI files, which may reserve them to the owner.

## Applying live

Changing a live setting changes who can do what, so it is critical. Apply one only after the user's explicit yes to that item in this session, naming the exact command and its effect first; a run where nobody can answer never applies one. Right before the write, read the live setting again and compare it with the one the pull request started from: a rule someone added meanwhile goes back to the user, and the write keeps it. Read the setting back after the write and report it. Never weaken a rule to let a change through, and never add a bypass actor without that yes.

Output names private repositories only to the user: never in an issue, a pull request or a comment of a public repository.
