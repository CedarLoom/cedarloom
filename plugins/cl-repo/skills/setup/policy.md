# Watcher config, labels, issue template and code owners

Contents: [cedarloom.json](#cedarloomjson), [Labels](#labels), [Issue template](#issue-template), [Code owners](#code-owners), [Review and report](#review-and-report).

`<owner/repo>` is the repository `git remote get-url origin` names, so a fork's clone never reaches its upstream. `<workflow skill folder>` is the folder of the `cl-workflow:workflow` skill, `<coordinate skill folder>` the folder of the `cl-orchestration:coordinate` skill.

## cedarloom.json

The [watcher](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md) reads `cedarloom.json` from the root of the default branch. Read only reads it from origin the same way, with `gh api repos/<owner/repo>/contents/cedarloom.json -H "Accept: application/vnd.github.raw+json"`, never from the working tree. An HTTP 404 means absent only once `gh api repos/<owner/repo>` succeeds. Any other failure of either read stops this part, and the plan names it.

Check a file with `node <workflow skill folder>/config.mts --repository <file> --repo <owner/repo>`, which exits 0 for a file it takes. For origin's file, pipe the read into `--repository -`. Each error line names its file and key; an error that names another file is the machine config's, for the report.

The committed file holds only these keys:

- `$schema`: `https://cedarloom.github.io/cedarloom/schema/cedarloom.json`.
- `trustedAuthors` (ask, recommending none): the logins the user names, such as review bots or `dependabot[bot]`. The watcher follows their text and follows up on and may merge their pull requests. The committed list replaces the machine config's.
- `sensitivePaths`: the trigger paths of each deploy-on-merge workflow the user keeps out of the watcher's merges ([AGENTS.md and CLAUDE.md](SKILL.md#4-agentsmd-and-claudemd) asks). The watcher never merges a pull request that touches one, on top of its built-in list.
- `models`: only when the user asks for model roles for every contributor; another model change goes into the report as a `models` block for the machine config. A committed role may raise a role of the machine config, never lower it.

Say in the plan: the watcher merges only where the machine config `${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/cedarloom.json` turns `merge` on, for every repository or in its `repos` section. A committed `"merge": true` turns nothing on. Setup writes no machine config: the report gives the line for the user to add.

- Absent: propose the file, committed in a shared and in a local setup, with `$schema` and each key that has a value, two-space indented and with a final newline. Without a value for any key, propose no file and say so.
- Present, check exits 0: keep each key. Propose only the answers it lacks as one plan item: `sensitivePaths` entries added, never one removed, and `trustedAuthors` only where the user changes it.
- Present, with an `unknown key` error or a `merge` that is no `true` or `false` (an older file's merge object): propose a replacement as one destructive plan item. It drops each refused key and such a `merge`, names each with its value, keeps the other valid keys, and adds the answers. Ask whether the paths of a dropped `merge.ownerOnlyPaths` go into `sensitivePaths`. Never keep, translate or move a refused key's value silently: a value enters a kept key only as the user's answer.
- Present, with only other errors (no valid JSON, another bad value): propose nothing, and name each error in the report as the owner's to fix.

## Labels

`labels.mjs` below is `node <skill folder>/labels.mjs`, with `<skill folder>` as step 5 of SKILL.md names it; it holds the label set and each label's meaning.

- Read only: `gh label list -R <owner/repo> --limit 1000 --json name | labels.mjs missing` prints each missing label with its meaning; each is a plan item.
- Apply: `labels.mjs create <owner/repo> <label>...` with the approved labels. Name each command it prints as not created in the report.

## Issue template

Where the repository has no `.github/ISSUE_TEMPLATE` folder and its owner has no default issue templates (`gh api repos/<owner>/.github/contents/.github/ISSUE_TEMPLATE` answers 404), propose [issue-templates/work.md](issue-templates/work.md) as `.github/ISSUE_TEMPLATE/work.md` as a plan item, committed. It labels a new issue `cl:triage`: on a public repository anyone can file through it.

## Code owners

Where the repository has no `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`, propose `.github/CODEOWNERS` as a plan item, committed:

1. Copy `<coordinate skill folder>/codeowners.txt` without its `#` lines.
2. Replace `@OWNER` with the owner's user login, never an organization name.
3. Add `/<path> @<login>` for each `sensitivePaths` entry of `cedarloom.json` as the plan leaves it, without a trailing `/`: the watcher takes the entry as a file or a folder.
4. Leave out each entry with a space, `[` or `]`, and name it in the report: CODEOWNERS cannot take it.

Say in the plan:

- The watcher counts each login in it as a trusted author: it follows up on and may merge their pull requests.
- It enforces nothing while the workers and the owner share one GitHub login. That login is author and code owner at once, and GitHub lets no author approve their own pull request. So leave "Require review from Code Owners" off: with it on, every pull request on these paths waits for a bypass ([about code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)).
- Where that review is already required on the default branch, the file binds once committed. Look for a `pull_request` rule with `require_code_owner_review` set to `true` in `gh api --paginate repos/<owner/repo>/rules/branches/<branch>`. Also look for `required_pull_request_reviews.require_code_owner_reviews` set to `true` in `gh api repos/<owner/repo>/branches/<branch>/protection`: a 404 with `Branch not protected` means none, and any other failure means the plan says it could not be read.
- GitHub matches its paths with case, so `Agents.md` or `.Claude/` escape it. The watcher's sensitive paths match without case and catch them.

## Review and report

- Review also checks a new or changed `cedarloom.json`: the check above exits 0, and the file holds `$schema` and only the keys and values the plan named. No refused key stays, `models` appears only where the user asked, and no machine config was written.
- Report: the `cedarloom.json` item with each refused key it dropped, the machine config's `merge` line and `models` text for the user to add, if any, and each label not created.
