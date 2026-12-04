# Red runs

How the project bot sorts the red runs of a pull request head ([Pull request events](bot-project.md#pull-request-events)) or default branch tip ([catch-up](bot-catch-up.md#the-run) condition 2) before it acts on them. Names are those of [bot-project.md](bot-project.md); `<repo key>` is the repository's `<owner>+<repo>` in lower case.

## Sort

A red job or check has the state `FAILURE`, `TIMED_OUT`, `CANCELLED`, `STARTUP_FAILURE` or `ERROR`, which `gh run view --json jobs` gives as a lower-case `conclusion`. For each red job, its run and job id from the `link` of `gh pr checks <n> -R <owner/repo> --json name,state,link` (a pull request) or from `gh run list -R <owner/repo> --commit <tip> --json databaseId,conclusion` and `gh run view <run id> -R <owner/repo> --json jobs` (the tip):

1. **Log.** `gh run view <run id> -R <owner/repo> --job <job id> --log-failed > <run folder>/<job id>.log`, and the run's `attempt`, `workflowName` and `jobs` from `gh run view <run id> -R <owner/repo> --json attempt,workflowName,jobs`; a run that `reruns` in `pr-<key>.json` lists sorts as attempt 2 at least, so a refused rerun is reported.
2. **First failing commit.** On the default branch: the oldest commit of `git -C <clone> rev-list --reverse <passed>..<tip>`, `passed` from `tip-<repo key>.json` (none: the tip), whose run of that workflow failed (`gh run list -R <owner/repo> --workflow <workflow> --commit <sha> --json conclusion`); on a pull request, its oldest commit, the first of `git -C <clone> rev-list --reverse origin/<default branch>..<head>`, so a branch without the change holds none of its commits.
3. **Retry evidence.** `--retry-passed` when an earlier attempt of the job on the same head passed: `gh run view <run id> -R <owner/repo> --attempt <k> --json jobs` for each `k` below `attempt`.
4. **Other branches.** `--failed-elsewhere` when the same job failed with the same first error (its log through step 5) in one of the last 20 failed push runs of the workflow (`gh run list -R <owner/repo> --workflow <workflow> --event push --status failure --limit 20 --json databaseId,headBranch,headSha`) on another branch whose head does not hold the first failing commit (`git -C <clone> merge-base --is-ancestor <commit> <head>` exits 1). A pull request run does not count: it tests a merge with the default branch, so it holds that branch's commits. The evidence can sort a failed test flaky, never a run infrastructure.
5. **Sort.** `node <skill folder>/red-run.mjs <log> --attempt <attempt> [--conclusion <conclusion>...] [--retry-passed] [--failed-elsewhere] --flaky <state>/flaky-<repo key>.json > <run folder>/<job id>.json` writes `{ kind, firstError, test, reason }`, with one `--conclusion` for each completed job of the run whose `conclusion` is not `success`, `skipped` or `neutral`. Read the log from `firstError`, not the last line: the lines after it are mostly its consequences.

The head is real when one red job is, else infrastructure when one is, else flaky when one is, else cancelled.

## Act

- **real:** a fix run only for this kind. Its prompt names each job's first error and the first failing commit.
- **flaky:** `state flaky <state> <owner/repo> <run folder>/<job id>.json` for each flaky job; the flaky list `flaky-<repo key>.json` holds `{ test, firstSeen, count }` per test. Then, for each red run on its first attempt, one rerun, `gh run rerun <run id> -R <owner/repo> --failed` (one that gh refuses as the run is running again counts as done), and nothing else recorded: the rerun's result starts the next run. `red-run.mjs` sorts a later attempt as flaky only when an earlier one passed, so a test that fails its rerun comes back real. A flaky head with no run on its first attempt gets no rerun: it is reported as an infrastructure one is.
- **infrastructure:** no fix run and no rerun. The report names each job, its first error and the evidence (`reason`).
- **cancelled:** every failed job was cancelled or timed out, on the run's first attempt. One rerun of each such run, `gh run rerun <run id> -R <owner/repo> --failed`, a refusal counted as done as for flaky; on a pull request head, add `<run id>` to `reruns` in `pr-<key>.json` with `state write`. No flaky list entry and no report: the rerun's result starts the next run, and a rerun that fails again sorts as another kind.
