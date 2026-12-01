# Red runs

How the project bot sorts a red run before it acts on it: a red head ([Pull request events](bot-project.md#pull-request-events)) and a red default branch tip ([catch-up](bot-catch-up.md#the-run) condition 2). Names are those of [bot-project.md](bot-project.md); `<repo key>` is the repository's `<owner>+<repo>` in lower case.

## Sort

For each red job of the run:

1. **Log.** `gh run view <run id> -R <owner/repo> --job <job id> --log-failed > <run folder>/<job id>.log`, and the run's `attempt`, `headSha` and `workflowName` from `gh run view <run id> -R <owner/repo> --json attempt,headSha,workflowName`.
2. **First failing commit.** On the default branch: the oldest commit of `git -C <clone> rev-list --reverse <passed>..<tip>`, `passed` from `tip-<repo key>.json`, whose run of that workflow failed (`gh run list -R <owner/repo> --workflow <workflow> --commit <sha> --json conclusion`); on a pull request, its head.
3. **Retry evidence.** `--retry-passed` when an earlier attempt of the job on the same head passed: `gh run view <run id> -R <owner/repo> --attempt <k> --json jobs` for each `k` below `attempt`.
4. **Other branches.** `--failed-elsewhere` when the same job failed with the same first error (its log through step 5) in one of the last 20 failed runs of the workflow (`gh run list -R <owner/repo> --workflow <workflow> --status failure --limit 20 --json databaseId,headBranch,headSha`) on another branch whose head does not hold the first failing commit (`git -C <clone> merge-base --is-ancestor <commit> <head>` exits 1).
5. **Sort.** `node <skill folder>/red-run.mjs <log> --attempt <attempt> [--retry-passed] [--failed-elsewhere] --flaky <state>/flaky-<repo key>.json` prints `{ kind, firstError, test, reason }`. Read the log from `firstError`, the first error, not the last line: the lines after it are mostly its consequences.

The run is real when one job is, else infrastructure when one job is, else flaky.

## Act

- **real:** a fix run only for this kind. Its prompt names each job's first error and the first failing commit.
- **flaky:** `state flaky <state> <owner/repo> --test '<test>'` for each flaky job; the flaky list `flaky-<repo key>.json` holds `{ test, firstSeen, count }` per test. Then one rerun on the run's first attempt, `gh run rerun <run id> -R <owner/repo> --failed`, and nothing else recorded: the rerun's result starts the next run. `red-run.mjs` sorts a later attempt as flaky only when an earlier one passed, so a test that fails its rerun comes back real. A flaky run past its first attempt gets no rerun: it is reported as an infrastructure one is.
- **infrastructure:** no fix run and no rerun. The report names each job, its first error and the evidence (`reason`).
